// FindMyRead browse/search page (static port of books, plus
// the ?view=genres grid from genres). 24 books per page.
(function () {
  'use strict';

  // Guests: normal navbar, view-only. Signed in: sidebar shell.
  var chromeReady = FMR.applyPublicChrome('books.html',
    FMR.qs('view') === 'genres' || FMR.qs('genre') ? 'genres' : 'all-books');

  var PAGE_SIZE = 24;

  var q = (FMR.qs('q') || '').trim();
  var genreId = parseInt(FMR.qs('genre'), 10) || 0;
  var sort = FMR.qs('sort') || 'rating';
  var page = Math.max(1, parseInt(FMR.qs('page'), 10) || 1);
  var viewGenres = FMR.qs('view') === 'genres';

  var gridEl = document.getElementById('booksGrid');
  var infoEl = document.getElementById('resultsInfo');
  var paginationEl = document.getElementById('pagination');
  var genreSelect = document.getElementById('genre');

  document.getElementById('q').value = q;
  var sortSelect = document.getElementById('sort');
  if (Array.prototype.some.call(sortSelect.options, function (o) {
    return o.value === sort;
  })) {
    sortSelect.value = sort;
  } else {
    sort = 'rating';
    sortSelect.value = sort;
  }

  if (viewGenres) {
    // Genre classification only: no book-browsing section below.
    document.getElementById('booksHeading').textContent = 'Browse by Genre';
    document.getElementById('booksSubheading').textContent =
      'Discover books organized by category';
    document.getElementById('genreGridSection').hidden = false;
    ['filterCard', 'resultsRow', 'booksGrid', 'pagination'].forEach(function (id) {
      var el = document.getElementById(id);
      el.hidden = true;
      el.style.display = 'none';
    });
    document.title = 'Genres - FindMyRead';
  } else if (genreId) {
    document.getElementById('genreBack').hidden = false;
  }

  function emptyGrid(title, text) {
    var filtering = !!(q || genreId);
    gridEl.innerHTML = FMR.emptyState({
      icon: 'fa-magnifying-glass', title: title, text: text,
      actionLabel: filtering ? 'Clear search & filters' : 'Browse all books',
      actionHref: 'books.html',
      actionIcon: filtering ? 'fa-xmark' : 'fa-book',
    });
  }

  function pageUrl(targetPage) {
    var params = new URLSearchParams();
    if (q) params.set('q', q);
    if (genreId) params.set('genre', genreId);
    if (sort !== 'rating') params.set('sort', sort);
    if (viewGenres) params.set('view', 'genres');
    params.set('page', targetPage);
    return 'books.html?' + params.toString();
  }

  function renderPagination(total) {
    var totalPages = Math.ceil(total / PAGE_SIZE);
    if (totalPages <= 1) {
      paginationEl.innerHTML = '';
      return;
    }
    var html = '<div class="flex gap-2">';
    if (page > 1) {
      html += '<a href="' + pageUrl(page - 1) + '" class="btn btn-outline btn-sm">' +
        '<i class="fas fa-chevron-left"></i> Previous</a>';
    }
    var from = Math.max(1, page - 2);
    var to = Math.min(totalPages, page + 2);
    for (var i = from; i <= to; i++) {
      html += '<a href="' + pageUrl(i) + '" class="btn ' +
        (i === page ? 'btn-primary' : 'btn-outline') + ' btn-sm">' + i + '</a>';
    }
    if (page < totalPages) {
      html += '<a href="' + pageUrl(page + 1) + '" class="btn btn-outline btn-sm">' +
        'Next <i class="fas fa-chevron-right"></i></a>';
    }
    html += '</div><p class="text-secondary text-sm" style="width:100%;text-align:center;margin-top:0.75rem;">' +
      'Page ' + page + ' of ' + totalPages + '</p>';
    paginationEl.innerHTML = html;
  }

  function loadGenreOptions() {
    return FMR.genres().then(function (genres) {
      genres.forEach(function (genre) {
        var opt = document.createElement('option');
        opt.value = genre.id;
        opt.textContent = genre.name;
        if (genre.id === genreId) opt.selected = true;
        genreSelect.appendChild(opt);
      });
      return genres;
    });
  }

  function loadGenreGrid(genres, loggedIn) {
    var el = document.getElementById('genreGrid');
    if (!FMR.configured || !FMR.sb || !genres.length) {
      el.innerHTML = FMR.emptyState({
        icon: 'fa-tags', title: 'No genres yet',
        text: 'Genres will appear here once Supabase is connected and books are imported.',
        actionLabel: loggedIn ? 'Import books' : 'Browse books',
        actionHref: loggedIn ? 'import.html' : 'books.html',
        actionIcon: loggedIn ? 'fa-download' : 'fa-book',
      });
      return Promise.resolve();
    }
    return Promise.all(genres.map(function (genre) {
      return FMR.sb.from('books')
        .select('id', { count: 'exact', head: true })
        .eq('genre_id', genre.id)
        .then(function (res) { return { genre: genre, count: res.count || 0 }; })
        .catch(function () { return { genre: genre, count: 0 }; });
    })).then(function (rows) {
      rows.sort(function (a, b) {
        return b.count - a.count || a.genre.name.localeCompare(b.genre.name);
      });
      el.innerHTML = rows.map(function (row) {
        var desc = row.genre.description || '';
        if (desc.length > 100) desc = desc.slice(0, 100) + '...';
        return '<a href="books.html?genre=' + row.genre.id +
          '" class="card text-center genre-card"><div class="card-body">' +
          '<div class="genre-circle genre-circle-lg" style="background: ' +
            FMR.esc(row.genre.color || '#f97316') + ';">' +
            '<i class="fas fa-book"></i></div>' +
          '<h3>' + FMR.esc(row.genre.name) + '</h3>' +
          '<p class="text-secondary mb-2">' + row.count + (row.count === 1 ? ' book' : ' books') + '</p>' +
          (desc ? '<p class="text-sm text-light">' + FMR.esc(desc) + '</p>' : '') +
          '</div></a>';
      }).join('');
    });
  }

  var SORTS = {
    rating: [['average_rating', false], ['total_reviews', false]],
    reviews: [['total_reviews', false], ['average_rating', false]],
    newest: [['created_at', false]],
    title: [['title', true]],
    author: [['author', true]],
    year: [['publication_year', false]],
  };

  function loadBooks(loggedIn, genres) {
    if (!FMR.configured || !FMR.sb) {
      infoEl.textContent = 'Connect Supabase to browse the catalog.';
      emptyGrid('No books yet',
        'Books will appear here once Supabase is connected and the catalog is imported.');
      paginationEl.innerHTML = '';
      return Promise.resolve();
    }

    var query = FMR.sb.from('books')
      .select('*, genre:genres(name,color)', { count: 'exact' });

    if (q) {
      // Strip PostgREST or() syntax characters from the term.
      var term = q.replace(/[,()%\\]/g, ' ').trim();
      if (term) {
        query = query.or('title.ilike.%' + term + '%,author.ilike.%' + term + '%');
      }
    }
    if (genreId) query = query.eq('genre_id', genreId);

    (SORTS[sort] || SORTS.rating).forEach(function (pair) {
      query = query.order(pair[0], { ascending: pair[1], nullsFirst: false });
    });

    var from = (page - 1) * PAGE_SIZE;
    query = query.range(from, from + PAGE_SIZE - 1);

    return query.then(function (res) {
      if (res.error && res.error.code === 'PGRST103') {
        // Page past the end: PostgREST 416s the range. Report the
        // real total with an empty page instead of an error.
        var countQuery = FMR.sb.from('books')
          .select('id', { count: 'exact', head: true });
        if (q) {
          var term2 = q.replace(/[,()%\\]/g, ' ').trim();
          if (term2) {
            countQuery = countQuery.or(
              'title.ilike.%' + term2 + '%,author.ilike.%' + term2 + '%');
          }
        }
        if (genreId) countQuery = countQuery.eq('genre_id', genreId);
        return countQuery.then(function (countRes) {
          return { books: [], total: countRes.count || 0, pastEnd: true };
        });
      }
      if (res.error) throw res.error;
      var books = res.data || [];
      var total = res.count != null ? res.count : books.length;
      return FMR.applyCoverOverrides(books).then(function () {
        return { books: books, total: total };
      });
    }).then(function (result) {
      var books = result.books;
      var total = result.total;
      var genreName = '';
      if (genreId && genres) {
        var match = genres.filter(function (g) { return g.id === genreId; })[0];
        if (match) genreName = match.name;
      }
      if (genreId && genreName) {
        document.getElementById('booksSubheading').textContent =
          total + (total === 1 ? ' book' : ' books') + ' in ' + genreName;
      }
      if (!books.length) {
        infoEl.textContent = 'Showing 0 of ' + total + ' books' +
          (q ? ' for "' + q + '"' : '') +
          (genreName ? ' in ' + genreName : '');
        emptyGrid('No books found',
          q ? 'Nothing matches "' + q + '". Clear the search to browse the whole catalog.'
            : loggedIn
              ? 'No books in this genre yet. Import more books or browse all books.'
              : 'No books in this genre yet. Browse all books instead.');
        renderPagination(total);
        return;
      }
      infoEl.textContent = 'Showing ' + (from + 1) + '-' +
        Math.min(from + PAGE_SIZE, total) + ' of ' + total + ' books' +
        (q ? ' for "' + q + '"' : '') +
        (genreName ? ' in ' + genreName : '');
      gridEl.innerHTML = books.map(function (book) {
        return FMR.bookCard(book, { loggedIn: loggedIn });
      }).join('');
      renderPagination(total);
    }).catch(function (err) {
      FMR.fail(err, 'Could not load books.');
      infoEl.textContent = '';
      emptyGrid('Could not load books', 'Please try refreshing the page.');
      paginationEl.innerHTML = '';
    });
  }

  chromeReady.then(function (u) {
    var loggedIn = !!u;
    if (loggedIn && !viewGenres) {
      document.getElementById('recommendationsLink').innerHTML =
        '<a href="recommendations.html" class="btn btn-outline">' +
        '<i class="fas fa-magic"></i> Get Recommendations</a>';
    }
    FMR.bindBookCardActions(gridEl);
    loadGenreOptions().then(function (genres) {
      window.addEventListener('fmr:cover-changed', function () {
        if (!viewGenres) loadBooks(loggedIn, genres);
      });
      if (viewGenres) {
        loadGenreGrid(genres, loggedIn);
      } else {
        if (genreId) {
          var genre = genres.filter(function (g) { return g.id === genreId; })[0];
          if (genre) {
            document.getElementById('booksHeading').textContent = genre.name;
            document.getElementById('booksSubheading').textContent =
              genre.description || ('Books in ' + genre.name);
            document.title = genre.name + ' - FindMyRead';
          }
        }
        loadBooks(loggedIn, genres);
      }
    });
  });
})();
