// FindMyRead home page: hero search, featured books, popular
// genres and recent reviews (static port of index).
(function () {
  'use strict';

  FMR.renderChrome('index.html');

  var featuredEl = document.getElementById('featuredBooks');
  var genresEl = document.getElementById('popularGenres');
  var reviewsSection = document.getElementById('recentReviewsSection');
  var reviewsEl = document.getElementById('recentReviews');
  var ctaEl = document.getElementById('ctaAction');

  var isLoggedIn = false;
  function emptyState(el, icon, title, text) {
    el.innerHTML = FMR.emptyState({
      icon: icon, title: title, text: text,
      actionLabel: isLoggedIn ? 'Import books' : 'Create account',
      actionHref: isLoggedIn ? 'import.html' : 'register.html',
      actionIcon: isLoggedIn ? 'fa-download' : 'fa-user-plus',
    });
  }

  function formatDate(value) {
    if (!value) return '';
    var d = new Date(value);
    return isNaN(d) ? '' : d.toLocaleDateString(undefined,
      { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function loadFeatured(loggedIn) {
    if (!FMR.configured || !FMR.sb) {
      emptyState(featuredEl, 'fa-book', 'No books yet',
        'Connect Supabase and import some books to see featured titles here.');
      return Promise.resolve();
    }
    return FMR.sb.from('books')
      .select('*, genre:genres(name,color)')
      .order('average_rating', { ascending: false })
      .order('total_reviews', { ascending: false })
      .limit(6)
      .then(function (res) {
        if (res.error) throw res.error;
        var books = res.data || [];
        return FMR.applyCoverOverrides(books).then(function () { return books; });
      })
      .then(function (books) {
        if (!books.length) {
          emptyState(featuredEl, 'fa-book', 'No books yet',
            'Import some books and the highest rated titles will appear here.');
          return;
        }
        featuredEl.innerHTML = books.map(function (book) {
          return FMR.bookCard(book, { loggedIn: loggedIn });
        }).join('');
      })
      .catch(function (err) {
        FMR.fail(err, 'Could not load featured books.');
        emptyState(featuredEl, 'fa-exclamation-circle', 'Could not load books',
          'Please try refreshing the page.');
      });
  }

  function loadGenres() {
    if (!FMR.configured || !FMR.sb) {
      emptyState(genresEl, 'fa-tags', 'No genres yet',
        'Genres will appear here once Supabase is connected.');
      return Promise.resolve();
    }
    return FMR.genres().then(function (genres) {
      if (!genres.length) {
        emptyState(genresEl, 'fa-tags', 'No genres yet',
          'Genres will appear here once they are added.');
        return null;
      }
      // Exact per-genre counts (a genre_id tally would hit the
      // 1000-row PostgREST cap on a large catalog).
      return Promise.all(genres.map(function (genre) {
        return FMR.sb.from('books')
          .select('id', { count: 'exact', head: true })
          .eq('genre_id', genre.id)
          .then(function (res) {
            return { genre: genre, count: res.count || 0 };
          })
          .catch(function () { return { genre: genre, count: 0 }; });
      }));
    }).then(function (rows) {
      if (!rows) return;
      rows.sort(function (a, b) {
        return b.count - a.count || a.genre.name.localeCompare(b.genre.name);
      });
      genresEl.innerHTML = rows.slice(0, 8).map(function (row) {
        return '<a href="books.html?genre=' + row.genre.id + '" class="card text-center genre-card">' +
          '<div class="card-body">' +
            '<div class="genre-circle" style="background: ' +
              FMR.esc(row.genre.color || '#f97316') + ';">' +
              '<i class="fas fa-book"></i></div>' +
            '<h4>' + FMR.esc(row.genre.name) + '</h4>' +
            '<p>' + row.count + (row.count === 1 ? ' book' : ' books') + '</p>' +
          '</div></a>';
      }).join('');
    }).catch(function (err) {
      FMR.fail(err, 'Could not load genres.');
      emptyState(genresEl, 'fa-exclamation-circle', 'Could not load genres',
        'Please try refreshing the page.');
    });
  }

  function loadReviews() {
    if (!FMR.configured || !FMR.sb) return Promise.resolve();
    return FMR.sb.from('reviews')
      .select('*, book:books(title,author)')
      .order('created_at', { ascending: false })
      .limit(3)
      .then(function (res) {
        if (res.error) throw res.error;
        var reviews = res.data || [];
        if (!reviews.length) return null;
        // reviews.user_id references auth.users, so usernames come
        // from a separate profiles lookup (no embed possible).
        var ids = reviews.map(function (r) { return r.user_id; }).filter(Boolean);
        return FMR.sb.from('profiles').select('id,username,first_name')
          .in('id', ids)
          .then(function (profRes) {
            var byId = {};
            (profRes.data || []).forEach(function (p) { byId[p.id] = p; });
            return { reviews: reviews, profiles: byId };
          });
      })
      .then(function (data) {
        if (!data) return;
        reviewsEl.innerHTML = data.reviews.map(function (review) {
          var prof = data.profiles[review.user_id] || {};
          var name = prof.first_name || prof.username || 'A reader';
          var book = review.book || {};
          var text = review.review_text || '';
          if (text.length > 150) text = text.slice(0, 150) + '...';
          return '<div class="card"><div class="card-body">' +
            '<div class="book-rating mb-2"><div class="stars">' +
              FMR.stars(review.rating) + '</div>' +
              '<span class="rating-text">' + FMR.esc(review.rating) + '/5</span></div>' +
            '<h4>' + FMR.esc(book.title || 'Unknown book') + '</h4>' +
            '<p class="text-secondary">by ' + FMR.esc(book.author || 'Unknown author') + '</p>' +
            (text ? '<p class="mb-2">' + FMR.esc(text) + '</p>' : '') +
            '<div class="flex justify-between items-center">' +
              '<small class="text-light">by ' + FMR.esc(name) + '</small>' +
              '<small class="text-light">' + FMR.esc(formatDate(review.created_at)) + '</small>' +
            '</div></div></div>';
        }).join('');
        reviewsSection.hidden = false;
      })
      .catch(function (err) {
        // Reviews are decorative on the home page; keep the section
        // hidden rather than showing an error state.
        if (window.console) console.error(err);
      });
  }

  FMR.user().then(function (u) {
    var loggedIn = !!u;
    isLoggedIn = loggedIn;
    // Signed-in users live in the sidebar app; home is for guests.
    if (loggedIn && FMR.qs('stay') !== '1') {
      window.location.replace('dashboard.html');
      return;
    }
    if (loggedIn && ctaEl) {
      ctaEl.innerHTML = '<a href="dashboard.html" class="btn btn-primary">' +
        '<i class="fas fa-tachometer-alt"></i> Go to Dashboard</a>';
    }
    FMR.bindBookCardActions(featuredEl);
    window.addEventListener('fmr:cover-changed', function () {
      loadFeatured(loggedIn);
    });
    loadFeatured(loggedIn);
    loadGenres();
    loadReviews();
  });
})();
