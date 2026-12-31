// Recommendation engine — three signals, per the owner's model:
// (a) books he has READ, (b) highest-rated books in the genres he reads,
// (c) books finished by readers who read the books he read.
//
// Taste seeds are finished ('read', weight 3) and favorite (weight 4)
// books, catalog and uploads alike; currently-reading is a weak seed
// (weight 1) and want-to-read carries ZERO genre/author affinity (intent,
// not taste) while still being excluded from candidates as shelved. Star
// ratings scale a seed: 5 stars x1.7, 4 x1.3, 3 x0.4 (near-neutral),
// 2 x-0.4, 1 x-1 — so a finished book rated <=2 is a negative signal and
// never a collaborative seed. Unshelved ratings: >=4 positive, 3 ~none,
// <=2 negative. Explicit favorite genres weigh 3, below read history, so
// what he actually finished dominates. Recency decay: half-life ~180
// days, floor 0.5. Candidates are catalog books not on any shelf and not
// owned as an upload (normalized title|author).
// Score: genre affinity (from read history) 40 / Bayesian quality 25
// (shrink toward 3.8, prior 50) / collaborative 25 (true taste
// similarity: cosine over finished/favorite sets, scaled by rating
// agreement on shared books; candidate scored by the summed similarity
// of similar readers who finished/favorited it) / author 5 / popularity
// 5 (log reviews); negative
// genre/author affinity sinks further. No seed signal (e.g. want-to-read
// only) is a cold start: quality + popularity, shelved books still
// excluded. Reasons name the dominant weighted contribution. Top 20 with
// diversity caps (6 per genre, 2 per author) then an uncapped second pass.
(function () {
  'use strict';

  var PAGE = 1000;

  // Finished/favorite books are the taste seeds; currently-reading is
  // weak; want-to-read is intent, not taste, so it weighs nothing.
  function statusWeight(status) {
    switch (status) {
      case 'favorites': return 4.0;
      case 'read': return 3.0;
      case 'currently_reading': return 1.0;
      case 'want_to_read': return 0.0;
      default: return 0.0;
    }
  }

  // How a star rating scales a shelved seed: >=4 boosts, 3 is
  // near-neutral, <=2 turns the signal negative.
  function ratingFactor(rating) {
    var r = Number(rating);
    if (r >= 5) return 1.7;
    if (r >= 4) return 1.3;
    if (r >= 3) return 0.4;
    if (r >= 2) return -0.4;
    return -1.0;
  }

  function recencyWeight(date) {
    if (!date) return 0.7;
    var ageDays = Math.max(0, (Date.now() - new Date(date).getTime()) / 86400000);
    if (isNaN(ageDays)) return 0.7;
    return Math.max(0.5, Math.pow(0.5, ageDays / 180));
  }

  function normalizeBookKey(title, author) {
    function clean(value) {
      return String(value == null ? '' : value).toLowerCase().trim()
        .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
    }
    return clean(title) + '|' + clean(author);
  }

  // Page through a query with range() in 1000-row chunks. makeQuery()
  // must return a fresh query builder each call. cap stops runaway
  // collaborative scans on very large data sets.
  async function fetchAll(makeQuery, cap) {
    var rows = [];
    var from = 0;
    cap = cap || Infinity;
    while (rows.length < cap) {
      var res = await makeQuery().range(from, from + PAGE - 1);
      if (res.error) throw res.error;
      var batch = res.data || [];
      rows = rows.concat(batch);
      if (batch.length < PAGE) break;
      from += PAGE;
    }
    return rows.slice(0, cap);
  }

  async function generate(userId) {
    var sb = window.FMR && window.FMR.sb;
    if (!sb) throw new Error('Supabase is not connected yet.');
    if (!userId) {
      var u = await window.FMR.user();
      if (!u) throw new Error('You must be logged in.');
      userId = u.id;
    }

    var profileRes = await sb.from('profiles')
      .select('reading_preferences').eq('id', userId).maybeSingle();
    if (profileRes.error) throw profileRes.error;
    var preferences = (profileRes.data && profileRes.data.reading_preferences) || {};
    var favoriteGenres = preferences.favorite_genres || [];

    // ---- Taste profile ---------------------------------------------
    var genreScore = {};    // genre_id => weighted affinity (can go negative)
    var genreName = {};
    var authorScore = {};   // normalized author => affinity
    var authorName = {};
    var genreExample = {};  // genre_id => title of a finished/favorite book
    var ownedBookIds = {};
    var ownedKeys = {};     // normalized title|author already owned
    var likedBookIds = {};  // collaborative seeds: finished/favorite, not rated <=2
    var tasteBookIds = {};  // all finished/favorite catalog books (similarity set)
    var seedTitleById = {}; // seed book_id => title, for truthful reasons
    var authorRead = {};    // author key => user finished/favorited their work

    // exampleTitle is only passed for finished/favorite books, so a
    // "Because you read ..." reason is never claimed for a book merely
    // shelved, started, or rated. readAuthor likewise.
    function addSignal(genreId, gName, author, weight, exampleTitle, readAuthor) {
      if (!weight) return;
      if (genreId) {
        genreScore[genreId] = (genreScore[genreId] || 0) + weight;
        if (gName) genreName[genreId] = gName;
        if (exampleTitle && weight > 0 && !(genreId in genreExample)) {
          genreExample[genreId] = exampleTitle;
        }
      }
      var authorKey = String(author == null ? '' : author).toLowerCase().trim();
      if (authorKey !== '') {
        authorScore[authorKey] = (authorScore[authorKey] || 0) + weight;
        authorName[authorKey] = author;
        if (readAuthor && weight > 0) authorRead[authorKey] = true;
      }
    }

    // Catalog history on every shelf, joined with the user's ratings.
    var bookEmbed = 'book:books(id,title,author,genre_id,genre:genres(name,color))';
    var history = await fetchAll(function () {
      return sb.from('user_reading_lists')
        .select('book_id,list_type,added_at,' + bookEmbed)
        .eq('user_id', userId).order('book_id').order('list_type');
    });
    var ownReviews = await fetchAll(function () {
      return sb.from('reviews')
        .select('book_id,rating,created_at,' + bookEmbed)
        .eq('user_id', userId).order('book_id');
    });
    var ratingByBook = {};
    ownReviews.forEach(function (r) { ratingByBook[r.book_id] = r.rating; });
    var shelvedIds = {};

    // A book may be favorite + one status: collapse its rows to a
    // single seed at the MAX weight so it never double-counts.
    var seedByBook = {};
    history.forEach(function (row) {
      var book = row.book;
      if (!book) return;
      shelvedIds[row.book_id] = true;
      ownedBookIds[row.book_id] = true;
      ownedKeys[normalizeBookKey(book.title, book.author)] = true;

      var weight = statusWeight(row.list_type) * recencyWeight(row.added_at);
      var rating = ratingByBook[row.book_id];
      if (rating) weight *= ratingFactor(rating);
      var finishedOrFavorite = row.list_type === 'read'
        || row.list_type === 'favorites';
      var prev = seedByBook[row.book_id];
      if (!prev || weight > prev.weight) {
        seedByBook[row.book_id] = {
          book: book, weight: weight,
          finishedOrFavorite: finishedOrFavorite ||
            !!(prev && prev.finishedOrFavorite),
        };
      } else if (finishedOrFavorite) {
        prev.finishedOrFavorite = true;
      }

      if (finishedOrFavorite) tasteBookIds[row.book_id] = true;
      if (finishedOrFavorite && !(rating != null && Number(rating) <= 2)) {
        likedBookIds[row.book_id] = true;
        seedTitleById[row.book_id] = book.title;
      }
    });
    Object.keys(seedByBook).forEach(function (bookId) {
      var seed = seedByBook[bookId];
      addSignal(seed.book.genre_id, seed.book.genre && seed.book.genre.name,
        seed.book.author, seed.weight,
        seed.finishedOrFavorite ? seed.book.title : null,
        seed.finishedOrFavorite);
    });

    // Ratings on books that are not on any shelf still say something:
    // >=4 is a positive seed, 3 is ~no signal, <=2 is negative. They are
    // affinity only — collaborative seeds stay finished/favorite books.
    ownReviews.forEach(function (row) {
      if (shelvedIds[row.book_id] || !row.book) return;
      var book = row.book;
      var weight = (Number(row.rating) - 3) * 1.5;
      addSignal(book.genre_id, book.genre && book.genre.name, book.author,
        weight, null, false);
    });

    // Uploaded books: classified genre + author + reading status.
    var uploads = await fetchAll(function () {
      return sb.from('user_library_books')
        .select('*,genre:genres(name,color)')
        .eq('user_id', userId).order('id');
    });
    uploads.forEach(function (book) {
      ownedKeys[normalizeBookKey(book.title, book.author)] = true;
      // Favorite (is_favorite or legacy status) + status: one seed
      // at the max of the two weights, never summed.
      var isFav = window.FMR.uploadIsFavorite(book);
      var status = window.FMR.uploadStatus(book);
      var weight = Math.max(statusWeight(status), isFav ? statusWeight('favorites') : 0)
        * recencyWeight(book.added_at);
      var finishedOrFavorite = status === 'read' || isFav;
      addSignal(book.genre_id, book.genre && book.genre.name, book.author,
        weight, finishedOrFavorite ? book.title : null, finishedOrFavorite);
    });

    // Explicit favorite genres from the profile (stored as names). Weight
    // 3 — one finished book's worth — so read history dominates them.
    if (favoriteGenres.length) {
      var genreRes = await sb.from('genres').select('id,name').in('name', favoriteGenres);
      if (genreRes.error) throw genreRes.error;
      (genreRes.data || []).forEach(function (genre) {
        addSignal(genre.id, genre.name, null, 3.0, null, false);
      });
    }

    var maxGenre = Math.max.apply(null, [0].concat(Object.values(genreScore)));
    var maxAuthor = Math.max.apply(null, [0].concat(Object.values(authorScore)));
    // Denominators fall back to the strongest negative signal so a
    // disliked genre/author still sinks candidates on a cold start.
    var genreDenom = maxGenre > 0 ? maxGenre
      : Math.max.apply(null, [0].concat(Object.values(genreScore)
        .map(function (v) { return Math.abs(v); })));
    var authorDenom = maxAuthor > 0 ? maxAuthor
      : Math.max.apply(null, [0].concat(Object.values(authorScore)
        .map(function (v) { return Math.abs(v); })));
    // A profile means actual seed signal. Want-to-read-only (zero
    // affinity) or only-disliked books get the cold-start treatment.
    var hasProfile = maxGenre > 0 || maxAuthor > 0
      || Object.keys(likedBookIds).length > 0;

    // ---- Collaborative filtering ------------------------------------
    // "Books read by people who have the same taste as me": each other
    // reader who finished/favorited at least one seed book gets a true
    // taste-similarity weight — cosine over the two finished/favorite
    // sets (so a reader who shares 1 seed among hundreds of books counts
    // for little), scaled by rating agreement on shared books where both
    // rated (matching ratings boost up to x1.25, opposite ratings cut to
    // x0.6, no co-ratings is neutral). A candidate scores by the summed
    // similarity of similar readers who finished/favorited it. Reading
    // lists and reviews are readable by all authenticated users (RLS).
    var collabScore = {};      // book_id => summed reader similarity
    var collabReaders = {};    // book_id => {user_id: true}
    var collabSeedCounts = {}; // book_id => {seed_book_id: reader count}
    var collabSeedTitle = {};  // book_id => best-shared seed title
    var collabSeedShare = {};  // book_id => fraction of its readers sharing that seed
    var likedIds = Object.keys(likedBookIds).map(Number);
    if (likedIds.length) {
      var overlapRows = [];
      for (var i = 0; i < likedIds.length; i += 200) {
        var chunk = likedIds.slice(i, i + 200);
        var part = await fetchAll(function () {
          return sb.from('user_reading_lists')
            .select('user_id,book_id')
            .in('book_id', chunk)
            .neq('user_id', userId)
            .in('list_type', ['read', 'favorites'])
            .order('user_id').order('book_id');
        }, 20000);
        overlapRows = overlapRows.concat(part);
      }
      var overlapByUser = {}; // user_id => set of liked book ids
      overlapRows.forEach(function (row) {
        if (!overlapByUser[row.user_id]) overlapByUser[row.user_id] = {};
        overlapByUser[row.user_id][row.book_id] = true;
      });
      var similarUsers = Object.keys(overlapByUser).map(function (uid) {
        return { id: uid, overlap: Object.keys(overlapByUser[uid]).length };
      }).sort(function (a, b) { return b.overlap - a.overlap; }).slice(0, 200);

      if (similarUsers.length) {
        var similarIds = similarUsers.map(function (s) { return s.id; });
        var theirBooks = [];
        for (var j = 0; j < similarIds.length; j += 100) {
          var idChunk = similarIds.slice(j, j + 100);
          var rowsPart = await fetchAll(function () {
            return sb.from('user_reading_lists')
              .select('user_id,book_id')
              .in('user_id', idChunk)
              .in('list_type', ['read', 'favorites'])
              .order('user_id').order('book_id');
          }, 20000);
          theirBooks = theirBooks.concat(rowsPart);
        }

        // Taste similarity per reader: cosine over finished/favorite
        // sets, scaled by rating agreement on shared books.
        var readerSets = {}; // user_id => {book_id: true}
        theirBooks.forEach(function (row) {
          if (!readerSets[row.user_id]) readerSets[row.user_id] = {};
          readerSets[row.user_id][row.book_id] = true;
        });
        var tasteIds = Object.keys(tasteBookIds).map(Number);
        var agreementSum = {};   // user_id => summed per-book agreement
        var agreementCount = {}; // user_id => co-rated shared books
        for (var k = 0; k < similarIds.length; k += 100) {
          var reviewChunk = similarIds.slice(k, k + 100);
          var reviewRows = await fetchAll(function () {
            return sb.from('reviews')
              .select('user_id,book_id,rating')
              .in('user_id', reviewChunk)
              .in('book_id', tasteIds)
              .order('user_id').order('book_id');
          }, 20000);
          reviewRows.forEach(function (row) {
            var mine = ratingByBook[row.book_id];
            if (mine == null) return;
            // 1 = identical rating, 0 = opposite ends of the scale.
            var agreement = 1 - Math.abs(Number(mine) - Number(row.rating)) / 4;
            agreementSum[row.user_id] = (agreementSum[row.user_id] || 0) + agreement;
            agreementCount[row.user_id] = (agreementCount[row.user_id] || 0) + 1;
          });
        }
        var similarityOf = {};
        similarIds.forEach(function (uid) {
          var theirSet = readerSets[uid] || {};
          var theirSize = Object.keys(theirSet).length;
          var shared = 0;
          tasteIds.forEach(function (bookId) {
            if (theirSet[bookId]) shared += 1;
          });
          if (!shared || !theirSize || !tasteIds.length) {
            similarityOf[uid] = 0;
            return;
          }
          var cosine = shared / Math.sqrt(tasteIds.length * theirSize);
          var ratingMultiplier = 1.0;
          if (agreementCount[uid]) {
            var avgAgreement = agreementSum[uid] / agreementCount[uid];
            ratingMultiplier = 0.6 + 0.65 * avgAgreement;
          }
          similarityOf[uid] = cosine * ratingMultiplier;
        });

        var seenReaderBook = {}; // a reader counts once per book, read+favorite or not
        theirBooks.forEach(function (row) {
          if (ownedBookIds[row.book_id]) return;
          var seenKey = row.user_id + '|' + row.book_id;
          if (seenReaderBook[seenKey]) return;
          seenReaderBook[seenKey] = true;
          collabScore[row.book_id] = (collabScore[row.book_id] || 0)
            + (similarityOf[row.user_id] || 0);
          if (!collabReaders[row.book_id]) collabReaders[row.book_id] = {};
          collabReaders[row.book_id][row.user_id] = true;
          // Which of this user's seeds did this reader share? Tallied so
          // the reason can name a real shared book.
          if (!collabSeedCounts[row.book_id]) collabSeedCounts[row.book_id] = {};
          Object.keys(overlapByUser[row.user_id] || {}).forEach(function (seedId) {
            collabSeedCounts[row.book_id][seedId] =
              (collabSeedCounts[row.book_id][seedId] || 0) + 1;
          });
        });
        Object.keys(collabSeedCounts).forEach(function (bookId) {
          var bestSeed = null;
          var bestCount = 0;
          Object.keys(collabSeedCounts[bookId]).forEach(function (seedId) {
            if (collabSeedCounts[bookId][seedId] > bestCount) {
              bestCount = collabSeedCounts[bookId][seedId];
              bestSeed = seedId;
            }
          });
          if (bestSeed != null && seedTitleById[bestSeed]) {
            collabSeedTitle[bookId] = seedTitleById[bestSeed];
            var readerTotal = Object.keys(collabReaders[bookId] || {}).length;
            collabSeedShare[bookId] = readerTotal ? bestCount / readerTotal : 0;
          }
        });
      }
    }
    var maxCollab = Math.max.apply(null, [0].concat(Object.values(collabScore)));

    // ---- Score every candidate ---------------------------------------
    var candidates = await fetchAll(function () {
      return sb.from('books')
        .select('id,title,author,genre_id,average_rating,total_reviews,'
          + 'genre:genres(name,color)')
        .order('id');
    });

    var scored = [];
    candidates.forEach(function (book) {
      if (ownedBookIds[book.id]) return;
      if (ownedKeys[normalizeBookKey(book.title, book.author)]) return;

      var rating = Number(book.average_rating) || 0;
      var reviews = Number(book.total_reviews) || 0;
      // Bayesian quality: shrink toward 3.8 until reviews pile up.
      var quality = (rating * reviews + 3.8 * 50) / (reviews + 50);
      var qualityScore = Math.max(0, Math.min(1, (quality - 3.2) / 1.6));
      var popularityScore = Math.min(1, Math.log10(reviews + 1) / 5);

      var genreAffinity = 0;
      if (book.genre_id && genreScore[book.genre_id] != null && genreDenom > 0) {
        genreAffinity = genreScore[book.genre_id] / genreDenom;
      }
      var authorKey = String(book.author || '').toLowerCase().trim();
      var authorAffinity = 0;
      if (authorScore[authorKey] != null && authorDenom > 0) {
        authorAffinity = authorScore[authorKey] / authorDenom;
      }
      var collabAffinity = maxCollab > 0
        ? (collabScore[book.id] || 0) / maxCollab : 0;

      var score;
      if (hasProfile) {
        // Genre he reads 40, highest-rated 25, similar readers 25,
        // author 5, popularity 5.
        score = 0.40 * genreAffinity
          + 0.25 * qualityScore
          + 0.25 * collabAffinity
          + 0.05 * authorAffinity
          + 0.05 * popularityScore;
      } else {
        // Cold start: highest-rated, well-reviewed books across genres.
        score = 0.75 * qualityScore + 0.25 * popularityScore;
      }
      // A genre/author the user rated badly should sink, not just fail
      // to rise — on top of the (already negative) main-weight term.
      if (genreAffinity < 0) score += 0.20 * genreAffinity;
      if (authorAffinity < 0) score += 0.10 * authorAffinity;

      scored.push({
        book: book,
        score: score,
        genreAffinity: genreAffinity,
        authorAffinity: authorAffinity,
        collabAffinity: collabAffinity,
        quality: quality,
        qualityScore: qualityScore,
      });
    });

    scored.sort(function (a, b) { return b.score - a.score; });

    // ---- Pick top 20 with diversity caps ------------------------------
    var picked = [];
    var pickedIds = {};
    var genreCounts = {};
    var authorCounts = {};
    [true, false].forEach(function (capped) {
      scored.forEach(function (entry) {
        if (picked.length >= 20 || pickedIds[entry.book.id]) return;
        var book = entry.book;
        var genreId = book.genre_id || 0;
        var authorKey = String(book.author || '').toLowerCase().trim();
        if (capped && ((genreCounts[genreId] || 0) >= 6
          || (authorCounts[authorKey] || 0) >= 2)) {
          return;
        }
        picked.push(entry);
        pickedIds[book.id] = true;
        genreCounts[genreId] = (genreCounts[genreId] || 0) + 1;
        authorCounts[authorKey] = (authorCounts[authorKey] || 0) + 1;
      });
    });

    // ---- Store with specific reasons ----------------------------------
    var rows = picked.map(function (entry) {
      var book = entry.book;
      var genreId = book.genre_id;
      var gName = (book.genre && book.genre.name) || genreName[genreId] || '';
      // The reason names whichever weighted contribution actually drove
      // the score, so it stays truthful to the model.
      var reason;
      if (!hasProfile) {
        reason = 'One of the highest-rated books right now — finish a book '
          + 'and recommendations will match what you read';
      } else {
        var genrePart = 0.40 * Math.max(0, entry.genreAffinity);
        var qualityPart = 0.25 * entry.qualityScore;
        var collabPart = 0.25 * entry.collabAffinity;
        var authorPart = 0.05 * Math.max(0, entry.authorAffinity);
        var dominant = Math.max(genrePart, qualityPart, collabPart, authorPart);
        var authorKey = String(book.author || '').toLowerCase().trim();
        if (dominant === collabPart && entry.collabAffinity > 0) {
          var readers = Object.keys(collabReaders[book.id] || {}).length;
          // Name a specific shared book only when it is the main link
          // (at least half of this book's similar readers share it);
          // otherwise the honest claim is taste similarity in general.
          if (collabSeedTitle[book.id] && collabSeedShare[book.id] >= 0.5) {
            reason = 'People who read "' + collabSeedTitle[book.id]
              + '" also read this'
              + (readers > 1
                ? ' — ' + readers + ' readers with your taste finished it'
                : '');
          } else {
            reason = 'Readers with your taste also finished this'
              + (readers > 1 ? ' (' + readers + ' of them)' : '');
          }
        } else if (dominant === genrePart && entry.genreAffinity > 0) {
          if (genreId && genreExample[genreId]) {
            reason = entry.qualityScore >= 0.5
              ? 'Because you read "' + genreExample[genreId]
                + '" — top-rated ' + gName + ' for you'
              : 'Because you read "' + genreExample[genreId]
                + '" — more ' + gName + ' like it';
          } else {
            // No finished/favorite example in this genre (affinity came
            // from a favorite genre, a current read, or a rating), so
            // don't claim he read it.
            reason = entry.qualityScore >= 0.5
              ? 'Top-rated ' + gName + ', matched to your taste'
              : 'More ' + gName + ', matched to your taste';
          }
        } else if (dominant === authorPart && entry.authorAffinity > 0) {
          reason = authorRead[authorKey]
            ? 'More by ' + book.author + ', whose books you have read'
            : 'More by ' + book.author + ', from your shelves';
        } else if (entry.qualityScore >= 0.5) {
          reason = gName
            ? 'One of the highest-rated ' + gName + ' books'
            : 'One of the highest-rated books in the catalog';
        } else if (entry.genreAffinity > 0 && gName) {
          reason = 'Matches your ' + gName + ' reading history';
        } else {
          reason = 'A pick matched to your reading taste';
        }
      }

      // Map score to a believable match percentage.
      var confidence = hasProfile
        ? Math.max(0.45, Math.min(0.98, 0.45 + entry.score * 0.65))
        : Math.max(0.45, Math.min(0.85, 0.40 + entry.score * 0.5));

      return {
        user_id: userId,
        book_id: book.id,
        reason: reason,
        algorithm: 'hybrid',
        confidence: Math.round(confidence * 100) / 100,
        book: book,
      };
    });

    var del = await sb.from('book_recommendations').delete().eq('user_id', userId);
    if (del.error) throw del.error;
    if (rows.length) {
      var insertRows = rows.map(function (r) {
        return {
          user_id: r.user_id, book_id: r.book_id, reason: r.reason,
          algorithm: r.algorithm, confidence: r.confidence,
        };
      });
      var ins = await sb.from('book_recommendations').insert(insertRows);
      if (ins.error) throw ins.error;
    }
    return rows;
  }

  window.FMR_RECS = { generate: generate };
})();
