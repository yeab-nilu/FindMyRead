// Open Library importer — faithful port of import-more-books.php.
// Brings every genre up to 55 popular, well-liked books (a little over
// 50 so dedupe never drops a genre under 50), fixes placeholder covers
// on seed books, and is safe to run again: existing books are skipped.
(function () {
  'use strict';
  var esc = FMR.esc;
  var TARGET = 55;
  var DELAY_MS = 350; // polite pause between Open Library requests

  // Specific genres first, broad ones last, so a mystery novel lands in
  // Mystery instead of being claimed by Fiction.
  var GENRE_SUBJECTS = [
    ['Mystery', ['mystery', 'detective fiction']],
    ['Romance', ['romance', 'love stories']],
    ['Science Fiction', ['science fiction']],
    ['Fantasy', ['fantasy']],
    ['Thriller', ['thriller', 'suspense fiction']],
    ['Historical Fiction', ['historical fiction']],
    ['Biography', ['biography', 'autobiography']],
    ['Self-Help', ['self-help', 'personal development']],
    ['Business', ['business', 'entrepreneurship']],
    ['Technology', ['computers', 'technology', 'programming']],
    ['Psychology', ['psychology']],
    ['Philosophy', ['philosophy']],
    ['Health & Fitness', ['health', 'fitness', 'nutrition']],
    ['Non-Fiction', ['nonfiction', 'history']],
    ['Fiction', ['fiction', 'literary fiction']],
  ];

  var countsArea = document.getElementById('genreCounts');
  var summaryArea = document.getElementById('importSummary');
  var logArea = document.getElementById('importLog');
  var importBtn = document.getElementById('importBtn');
  var running = false;
  var genreRows = []; // {id, name, count} sorted by name, for the counts grid

  FMRLibraryShell.render('import');

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function log(message, cls) {
    var line = document.createElement('div');
    if (cls) line.className = cls;
    line.innerHTML = message;
    logArea.appendChild(line);
    logArea.scrollTop = logArea.scrollHeight;
  }

  async function fetchJson(url) {
    var controller = ('AbortController' in window) ? new AbortController() : null;
    var timer = controller
      ? setTimeout(function () { controller.abort(); }, 25000) : null;
    try {
      var res = await fetch(url, controller ? { signal: controller.signal } : {});
      if (!res.ok) throw new Error('Open Library returned HTTP ' + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function openLibrarySearch(params) {
    var query = new URLSearchParams(params);
    query.set('fields', 'key,title,author_name,first_publish_year,cover_i,isbn,'
      + 'publisher,language,edition_count,number_of_pages_median,'
      + 'ratings_average,ratings_count,ratings_sortable,want_to_read_count,first_sentence');
    query.set('lang', 'en');
    var data = await fetchJson('https://openlibrary.org/search.json?' + query.toString());
    return (data && data.docs) || [];
  }

  function pickIsbn13(isbns) {
    if (!Array.isArray(isbns)) return null;
    for (var i = 0; i < isbns.length; i++) {
      var digits = String(isbns[i]).replace(/[^0-9]/g, '');
      if (digits.length === 13
        && (digits.indexOf('978') === 0 || digits.indexOf('979') === 0)) {
        return digits;
      }
    }
    return null;
  }

  // Same normalization as normalizeKey() in the PHP importer.
  function normalizeKey(title, author) {
    return (String(title || '') + '|' + String(author || ''))
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function isUsableCandidate(doc) {
    if (!doc.title || !doc.author_name || !doc.author_name[0] || !doc.cover_i) {
      return false;
    }
    if (pickIsbn13(doc.isbn) === null) return false;
    var year = parseInt(doc.first_publish_year, 10) || 0;
    if (year < 1400 || year > new Date().getFullYear() + 1) return false;
    // Well-liked only: a real reader rating, from more than a handful of people.
    var rating = Number(doc.ratings_average) || 0;
    var ratings = parseInt(doc.ratings_count, 10) || 0;
    var want = parseInt(doc.want_to_read_count, 10) || 0;
    if (rating < 3.6 || (ratings < 5 && want < 20)) return false;
    if (doc.language && doc.language.length
      && doc.language.indexOf('eng') === -1) return false;
    var title = String(doc.title).toLowerCase();
    var junk = ['study guide', 'sparknotes', 'summary of', 'workbook', 'coloring',
      'activity book', 'cliffsnotes', 'book club kit'];
    for (var i = 0; i < junk.length; i++) {
      if (title.indexOf(junk[i]) !== -1) return false;
    }
    return true;
  }

  function popularityScore(doc) {
    return (parseInt(doc.ratings_count, 10) || 0) * 3
      + (parseInt(doc.want_to_read_count, 10) || 0)
      + (parseInt(doc.edition_count, 10) || 0) * 2
      + Math.max(0, (Number(doc.ratings_average) || 0) - 3.5) * 50;
  }

  async function fetchAllBooks() {
    var rows = [], from = 0;
    for (;;) {
      var res = await FMR.sb.from('books')
        .select('id,isbn,title,author,genre_id,cover_image_url')
        .order('id').range(from, from + 999);
      if (res.error) throw res.error;
      rows = rows.concat(res.data || []);
      if (!res.data || res.data.length < 1000) return rows;
      from += 1000;
    }
  }

  function renderCounts() {
    countsArea.innerHTML = genreRows.map(function (g) {
      return '<div><strong>' + esc(g.name) + '</strong><br>' +
        '<span class="text-secondary">' + g.count + ' books</span></div>';
    }).join('') || '<p class="text-secondary">No genres found.</p>';
  }

  async function refreshCounts() {
    var genres = await FMR.genres();
    var books = await fetchAllBooks();
    var counts = {};
    books.forEach(function (b) {
      if (b.genre_id) counts[b.genre_id] = (counts[b.genre_id] || 0) + 1;
    });
    genreRows = genres.map(function (g) {
      return { id: g.id, name: g.name, count: counts[g.id] || 0 };
    });
    renderCounts();
    return books;
  }

  function setCount(genreId, count) {
    genreRows.forEach(function (g) { if (g.id === genreId) g.count = count; });
    renderCounts();
  }

  // Insert in small batches; if a batch fails (e.g. one duplicate ISBN),
  // fall back to one-by-one so the rest still land, like the PHP loop.
  async function insertBooks(rows) {
    var added = 0;
    for (var i = 0; i < rows.length; i += 25) {
      var batch = rows.slice(i, i + 25);
      var res = await FMR.sb.from('books').insert(batch);
      if (!res.error) { added += batch.length; continue; }
      for (var j = 0; j < batch.length; j++) {
        var single = await FMR.sb.from('books').insert(batch[j]);
        if (!single.error) added++;
      }
    }
    return added;
  }

  async function runImport() {
    if (running) return;
    running = true;
    importBtn.disabled = true;
    importBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> '
      + 'Importing... this can take a minute or two';
    summaryArea.innerHTML = '';
    logArea.innerHTML = '';
    var results = { genres: [], coversFixed: 0, errors: [] };

    try {
      var existing = await refreshCounts();
      var existingIsbns = {};
      var existingTitles = {};
      existing.forEach(function (row) {
        if (row.isbn) existingIsbns[String(row.isbn).replace(/[^0-9]/g, '')] = true;
        existingTitles[normalizeKey(row.title, row.author)] = row;
      });

      // 1) Fix placeholder covers on the original seed books.
      var placeholders = existing.filter(function (row) {
        return !row.cover_image_url
          || row.cover_image_url.indexOf('unsplash') !== -1;
      });
      if (placeholders.length) {
        log('Checking ' + placeholders.length + ' placeholder cover(s)…');
      }
      for (var p = 0; p < placeholders.length; p++) {
        var book = placeholders[p];
        try {
          var docs = await openLibrarySearch({
            q: book.title + ' ' + book.author + ' language:eng', limit: 5,
          });
          for (var d = 0; d < docs.length; d++) {
            var doc = docs[d];
            if (doc.cover_i
              && normalizeKey(doc.title, doc.author_name && doc.author_name[0])
                === normalizeKey(book.title, book.author)) {
              var upd = await FMR.sb.from('books')
                .update({
                  cover_image_url: 'https://covers.openlibrary.org/b/id/'
                    + parseInt(doc.cover_i, 10) + '-L.jpg',
                })
                .eq('id', book.id);
              if (!upd.error) results.coversFixed++;
              break;
            }
          }
        } catch (err) {
          log('Cover lookup failed for “' + esc(book.title) + '”: '
            + esc(err.message || err), 'log-warn');
        }
        await sleep(DELAY_MS);
      }
      if (results.coversFixed) {
        log('Fixed placeholder covers on ' + results.coversFixed + ' existing book(s).');
      }

      // 2) Top every genre up to the target with popular books.
      var genreIds = {};
      var genreCounts = {};
      genreRows.forEach(function (g) {
        genreIds[g.name] = g.id;
        genreCounts[g.name] = g.count;
      });

      for (var gi = 0; gi < GENRE_SUBJECTS.length; gi++) {
        var genreName = GENRE_SUBJECTS[gi][0];
        importBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> '
          + 'Importing genre ' + (gi + 1) + ' of ' + GENRE_SUBJECTS.length
          + ' (' + esc(genreName) + ')…';
        var subjects = GENRE_SUBJECTS[gi][1];
        if (!(genreName in genreIds)) {
          var msg = 'Genre "' + genreName + '" was not found in the database.';
          results.errors.push(msg);
          log(esc(msg), 'log-error');
          continue;
        }
        var genreId = genreIds[genreName];
        var before = genreCounts[genreName] || 0;
        var added = 0;

        try {
          if (before < TARGET) {
            log('<strong>' + esc(genreName) + '</strong>: ' + before
              + ' books — fetching candidates from Open Library…');
            // Pool candidates from each subject, most-editions and
            // highest-rated first, then rank by real popularity.
            var pool = {};
            for (var s = 0; s < subjects.length; s++) {
              var sorts = ['editions', 'rating'];
              for (var t = 0; t < sorts.length; t++) {
                try {
                  var found = await openLibrarySearch({
                    q: 'subject:"' + subjects[s] + '" language:eng',
                    sort: sorts[t],
                    limit: 100,
                  });
                  found.forEach(function (candidate) {
                    if (candidate.key) pool[candidate.key] = candidate;
                  });
                } catch (err) {
                  log('Open Library search failed for ' + esc(genreName)
                    + ' (' + esc(subjects[s]) + ', ' + sorts[t] + '): '
                    + esc(err.message || err), 'log-warn');
                }
                await sleep(DELAY_MS);
              }
            }

            var candidates = Object.values(pool).filter(isUsableCandidate)
              .sort(function (a, b) { return popularityScore(b) - popularityScore(a); });

            var toInsert = [];
            for (var c = 0; c < candidates.length; c++) {
              if (before + toInsert.length >= TARGET) break;
              var cand = candidates[c];
              var isbn = pickIsbn13(cand.isbn);
              var title = String(cand.title).trim();
              var author = String(cand.author_name[0]).trim();
              var titleKey = normalizeKey(title, author);
              if (existingIsbns[isbn] || existingTitles[titleKey]) continue;

              var firstSentence = Array.isArray(cand.first_sentence)
                ? cand.first_sentence[0] : cand.first_sentence;
              var description;
              if (firstSentence && String(firstSentence).trim().length >= 40) {
                description = String(firstSentence).trim();
              } else {
                description = 'A well-loved ' + genreName + ' title by ' + author
                  + ', first published in '
                  + (parseInt(cand.first_publish_year, 10) || '') + '.';
              }

              toInsert.push({
                isbn: isbn,
                title: title.slice(0, 255),
                author: author.slice(0, 255),
                publisher: cand.publisher && cand.publisher[0]
                  ? String(cand.publisher[0]).slice(0, 100) : null,
                publication_year: parseInt(cand.first_publish_year, 10) || null,
                genre_id: genreId,
                description: description.slice(0, 2000),
                cover_image_url: 'https://covers.openlibrary.org/b/id/'
                  + parseInt(cand.cover_i, 10) + '-L.jpg',
                average_rating: Math.round((Number(cand.ratings_average) || 0) * 100) / 100,
                total_reviews: parseInt(cand.ratings_count, 10) || 0,
                page_count: cand.number_of_pages_median
                  ? parseInt(cand.number_of_pages_median, 10) : null,
                language: 'English',
              });
              existingIsbns[isbn] = true;
              existingTitles[titleKey] = true;
            }

            added = await insertBooks(toInsert);
          }
        } catch (err) {
          var genreMsg = genreName + ': ' + (err.message || err);
          results.errors.push(genreMsg);
          log(esc(genreMsg), 'log-error');
        }

        var after = before + added;
        genreCounts[genreName] = after;
        setCount(genreId, after);
        results.genres.push({ name: genreName, before: before, added: added, after: after });
        log('<strong>' + esc(genreName) + '</strong>: ' + before + ' → ' + after
          + ' books (' + added + ' added)'
          + (after < 50
            ? ' <span class="log-warn">— still under 50, run the import again to fetch more.</span>'
            : ''));
      }

      await refreshCounts();
      renderSummary(results);
      FMR.toast('Import finished.', 'success');
    } catch (err) {
      FMR.fail(err, 'Import failed.');
      log(esc(err.message || 'Import failed.'), 'log-error');
    } finally {
      running = false;
      importBtn.disabled = false;
      importBtn.innerHTML = '<i class="fas fa-download"></i> '
        + 'Import popular books (50+ per genre)';
    }
  }

  function renderSummary(results) {
    var totalAdded = results.genres.reduce(function (sum, g) { return sum + g.added; }, 0);
    summaryArea.innerHTML =
      '<div class="card mb-4"><div class="card-header"><h3>Import finished</h3></div>' +
      '<div class="card-body">' +
      (results.coversFixed > 0
        ? '<p>Fixed placeholder covers on ' + results.coversFixed
          + ' existing book(s) with their real covers.</p>' : '') +
      '<p>Added ' + totalAdded + ' new book(s).</p>' +
      results.errors.map(function (e) {
        return '<p style="color:var(--danger-color);">' + esc(e) + '</p>';
      }).join('') +
      '<div class="grid grid-3">' + results.genres.map(function (g) {
        return '<div><strong>' + esc(g.name) + '</strong><br>' +
          '<span class="text-secondary">' + g.before + ' &rarr; ' + g.after
          + ' books (' + g.added + ' added)</span>' +
          (g.after < 50
            ? '<br><span style="color:var(--warning-color);">Still under 50 — '
              + 'run the import again to fetch more.</span>' : '') +
          '</div>';
      }).join('') + '</div>' +
      '<p class="mt-4"><a href="recommendations.html" class="btn btn-primary">' +
      '<i class="fas fa-magic"></i> Generate new recommendations</a> ' +
      '<a href="books.html" class="btn btn-secondary">' +
      '<i class="fas fa-book"></i> Browse the bigger catalog</a></p>' +
      '</div></div>';
  }

  importBtn.addEventListener('click', runImport);

  FMR.requireAuth().then(function (u) {
    if (!u) return;
    refreshCounts().catch(function (err) {
      FMR.fail(err, 'Could not count books per genre.');
      countsArea.innerHTML = '<p class="text-secondary">Could not load genre counts.</p>';
    });
  });
})();
