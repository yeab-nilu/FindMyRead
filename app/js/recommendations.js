// Recommendations page: stored recommendations (auto-generated when
// empty), reading-history context, and a Generate New button.
(function () {
  'use strict';
  var esc = FMR.esc;
  var currentUser = null;
  var generating = false;

  FMRLibraryShell.render('recommendations');
  var area = document.getElementById('recsArea');
  var contextArea = document.getElementById('historyContext');
  var generateBtn = document.getElementById('generateBtn');
  FMR.bindBookCardActions(area);

  function setGenerating(on) {
    generating = on;
    generateBtn.disabled = on;
    generateBtn.innerHTML = on
      ? '<i class="fas fa-spinner fa-spin"></i> Generating…'
      : '<i class="fas fa-sync"></i> Generate New Recommendations';
  }

  async function fetchStored() {
    var res = await FMR.sb.from('book_recommendations')
      .select('*, book:books(*, genre:genres(name,color))')
      .eq('user_id', currentUser.id)
      .order('confidence', { ascending: false })
      .order('created_at', { ascending: false });
    if (res.error) throw res.error;
    var rows = (res.data || []).filter(function (r) { return r.book; });
    await FMR.applyCoverOverrides(rows.map(function (r) { return r.book; }));
    return rows;
  }

  async function catalogCount() {
    var res = await FMR.sb.from('books')
      .select('id', { count: 'exact', head: true });
    if (res.error) throw res.error;
    return res.count || 0;
  }

  function renderRecs(rows, catalogTotal) {
    if (!rows.length) {
      if (catalogTotal === 0) {
        area.innerHTML = FMR.emptyState({
          icon: 'fa-book', title: 'The catalog is empty',
          text: 'Import popular books from Open Library first, then ' +
            'recommendations will have something to pick from.',
          actionLabel: 'Import books', actionHref: 'import.html',
          actionIcon: 'fa-download',
        });
      } else {
        area.innerHTML = FMR.emptyState({
          icon: 'fa-magic', title: 'No recommendations yet',
          text: 'Finish a book and mark it as read — recommendations are ' +
            'based on books you have finished, the highest-rated books in ' +
            'your genres, and readers with similar taste.',
          actionLabel: 'Generate recommendations',
          actionAttrs: 'id="emptyGenerateBtn"',
          actionIcon: 'fa-sync',
        });
        var btn = document.getElementById('emptyGenerateBtn');
        if (btn) btn.addEventListener('click', regenerate);
      }
      return;
    }
    area.innerHTML = '<div class="grid grid-3">' + rows.map(function (row) {
      return FMR.bookCard(row.book, {
        loggedIn: true,
        reason: row.reason,
        match: (Number(row.confidence) || 0) * 100,
      });
    }).join('') + '</div>';
  }

  // History tiles plus a top genres/authors summary. Like the engine,
  // this counts finished/favorite books (shelves + uploads) — want-to-read
  // is intent, not taste, so it doesn't shape the summary.
  async function renderContext() {
    var embed = 'book:books(title,author,genre:genres(name,color))';
    var listsRes = await FMR.sb.from('user_reading_lists')
      .select('book_id,list_type,added_at,' + embed)
      .eq('user_id', currentUser.id)
      .order('added_at', { ascending: false }).limit(1000);
    var uploadsRes = await FMR.sb.from('user_library_books')
      .select('*,genre:genres(name,color)')
      .eq('user_id', currentUser.id)
      .order('added_at', { ascending: false }).limit(1000);
    if (listsRes.error) throw listsRes.error;
    if (uploadsRes.error) throw uploadsRes.error;

    // Favorite + status is one book: collapse to one history entry
    // (Finished wins the label, then Favorites) so genre/author
    // counts never double-count it.
    var byBook = {};
    (listsRes.data || []).filter(function (r) { return r.book; })
      .forEach(function (r) {
        var prev = byBook[r.book_id];
        var rank = { read: 3, favorites: 2, currently_reading: 1, want_to_read: 0 };
        if (!prev || (rank[r.list_type] || 0) > (rank[prev.listType] || 0)) {
          byBook[r.book_id] = {
            title: r.book.title, author: r.book.author,
            listType: r.list_type, addedAt: r.added_at,
            genre: r.book.genre,
          };
        }
      });
    var history = Object.keys(byBook).map(function (id) { return byBook[id]; })
      .concat((uploadsRes.data || []).map(function (r) {
        var status = FMR.uploadStatus(r);
        return {
          title: r.title, author: r.author,
          listType: status === 'read' ? 'read'
            : (FMR.uploadIsFavorite(r) ? 'favorites' : status),
          addedAt: r.added_at,
          genre: r.genre,
        };
      })).sort(function (a, b) {
        return new Date(b.addedAt || 0) - new Date(a.addedAt || 0);
      });

    if (!history.length) { contextArea.innerHTML = ''; return; }

    var finishedOrFavorite = history.filter(function (h) {
      return h.listType === 'read' || h.listType === 'favorites';
    });
    var genreCounts = {};
    var genreColors = {};
    var authorCounts = {};
    finishedOrFavorite.forEach(function (h) {
      if (h.genre && h.genre.name) {
        genreCounts[h.genre.name] = (genreCounts[h.genre.name] || 0) + 1;
        genreColors[h.genre.name] = h.genre.color;
      }
      if (h.author) authorCounts[h.author] = (authorCounts[h.author] || 0) + 1;
    });
    function top(counts, n) {
      return Object.keys(counts).sort(function (a, b) {
        return counts[b] - counts[a];
      }).slice(0, n);
    }
    var topGenres = top(genreCounts, 5);
    var topAuthors = top(authorCounts, 5);

    // Finished/favorite tiles first (history is already newest-first);
    // fall back to the full history when nothing is finished yet.
    var tileSource = finishedOrFavorite.length ? finishedOrFavorite : history;
    var tiles = tileSource.slice(0, 5).map(function (book) {
      var title = book.title.length > 20 ? book.title.slice(0, 20) + '...' : book.title;
      var label = FMR.LIST_LABELS[book.listType]
        || String(book.listType || '').replace(/_/g, ' ');
      return '<div class="text-center">' +
        '<div style="width:60px;height:80px;background:linear-gradient(135deg,var(--primary-color),var(--secondary-color));' +
        'border-radius:var(--radius-sm);margin:0 auto 0.5rem;display:flex;align-items:center;justify-content:center;color:white;">' +
        '<i class="fas fa-book"></i></div>' +
        '<h4 style="font-size:0.8rem;margin-bottom:0.25rem;">' + esc(title) + '</h4>' +
        '<p style="font-size:0.7rem;color:var(--text-secondary);">' + esc(label) + '</p></div>';
    }).join('');

    var summary = '';
    if (topGenres.length || topAuthors.length) {
      summary = '<div class="context-chips" style="margin-top:1rem;">'
        + topGenres.map(function (name) {
          return '<span class="genre-chip" style="background:'
            + esc(genreColors[name] || '#f97316') + '">' + esc(name)
            + ' · ' + genreCounts[name] + '</span>';
        }).join('')
        + topAuthors.map(function (name) {
          return '<span class="genre-chip" style="background:var(--bg-tertiary)">' +
            '<i class="fas fa-pen"></i> ' + esc(name) + ' · ' + authorCounts[name] + '</span>';
        }).join('')
        + '</div>';
    }

    var heading = finishedOrFavorite.length
      ? 'Based on Books You\'ve Finished'
      : 'Your Reading History';
    contextArea.innerHTML =
      '<div class="card mb-4"><div class="card-header">' +
      '<h3>' + heading + '</h3></div>' +
      '<div class="card-body"><div class="grid grid-5">' + tiles + '</div>'
      + summary + '</div></div>';
  }

  async function load(autoGenerate) {
    var rows = await fetchStored();
    if (!rows.length && autoGenerate) {
      setGenerating(true);
      try {
        await FMR_RECS.generate(currentUser.id);
      } finally {
        setGenerating(false);
      }
      rows = await fetchStored();
    }
    renderRecs(rows, rows.length ? null : await catalogCount());
  }

  async function regenerate() {
    if (generating || !currentUser) return;
    setGenerating(true);
    area.innerHTML = '<p class="text-secondary text-center">Scoring the catalog ' +
      'against books you have finished…</p>' + FMR.skeletonCards(6);
    try {
      await FMR_RECS.generate(currentUser.id);
      await load(false);
      FMR.toast('New recommendations generated.', 'success');
    } catch (err) {
      FMR.fail(err, 'Could not generate recommendations.');
      load(false).catch(function () { /* keep error toast visible */ });
    } finally {
      setGenerating(false);
    }
  }

  generateBtn.addEventListener('click', regenerate);
  document.addEventListener('fmr:cover-changed', function () {
    if (currentUser) load(false).catch(function (err) { FMR.fail(err); });
  });

  FMR.requireAuth().then(async function (u) {
    if (!u) return;
    currentUser = u;
    try {
      await renderContext();
      await load(true);
    } catch (err) {
      FMR.fail(err, 'Could not load recommendations.');
      area.innerHTML = '<div class="fmr-empty">Could not load recommendations.</div>';
    }
  });
})();
