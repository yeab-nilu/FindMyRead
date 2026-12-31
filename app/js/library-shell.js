// FindMyRead shared library shell: the My Library sidebar (brand,
// search, Home nav, Libraries, Shelves, Genres, user footer) reused
// on pages that should look like My Library instead of the main site
// (Analytics, My Lists). My Library itself keeps its own markup.
//
// Usage: <aside class="library-sidebar" id="librarySidebar"></aside>
// in the page, load after js/common.js, then call
//   FMRLibraryShell.render('analytics')  // active keys: dashboard,
//   all-books, genres, recommendations, analytics, my-lists, profile, import
// Counts load async from Supabase (same logic as my-library.js:
// catalog membership deduped to Favorites + latest status, uploads
// by status/is_favorite); placeholders stay blank until they arrive.
(function () {
  'use strict';

  var FMR = window.FMR;
  var esc = FMR ? FMR.esc : function (v) { return String(v == null ? '' : v); };

  var SHELVES = [
    { type: 'want_to_read', label: 'Want to Read', icon: 'fa-clock' },
    { type: 'currently_reading', label: 'Currently Reading', icon: 'fa-book-open' },
    { type: 'read', label: 'Finished', icon: 'fa-circle-check' },
    { type: 'favorites', label: 'Favorites', icon: 'fa-heart' },
  ];
  var STATUS_LISTS = ['want_to_read', 'currently_reading', 'read'];

  function safeColor(color) {
    return /^#[0-9a-f]{3,8}$/i.test(color || '') ? color : '#f97316';
  }

  function shelfLink(shelf, label, icon, count) {
    var href = shelf === 'all' ? 'my-library.html'
      : 'my-library.html?shelf=' + shelf;
    return '<a href="' + href + '">' +
      '<i class="fas ' + icon + '"></i> ' + esc(label) +
      '<span class="sidebar-count">' + count + '</span></a>';
  }

  function render(active) {
    var host = document.getElementById('librarySidebar');
    if (!host) return;

    function navLink(href, icon, label, key, countId) {
      return '<a href="' + href + '"' +
        (active === key ? ' class="active" aria-current="page"' : '') + '>' +
        '<i class="fas ' + icon + '"></i> ' + label +
        (countId ? '<span class="sidebar-count" id="' + countId + '"></span>' : '') +
        '</a>';
    }

    host.innerHTML =
      '<a class="library-logo" href="dashboard.html">FindMyRead</a>' +
      '<form class="sidebar-search" id="shellSearchForm" role="search">' +
        '<i class="fas fa-magnifying-glass"></i>' +
        '<input type="search" id="shellSearch" placeholder="Search" ' +
          'aria-label="Search my library">' +
        '<kbd>Ctrl+K</kbd>' +
      '</form>' +
      '<nav class="sidebar-nav" id="sidebarNav">' +
        '<p class="sidebar-heading">Home</p>' +
        navLink('profile.html', 'fa-user', 'Profile', 'profile') +
        navLink('dashboard.html', 'fa-house', 'Dashboard', 'dashboard') +
        navLink('books.html', 'fa-book', 'All Books', 'all-books', 'shellCatalogCount') +
        navLink('books.html?view=genres', 'fa-layer-group', 'Genres', 'genres') +
        navLink('recommendations.html', 'fa-wand-magic-sparkles', 'Recommendations', 'recommendations') +
        navLink('analytics.html', 'fa-chart-column', 'Analytics', 'analytics') +
        navLink('reading-lists.html', 'fa-list', 'My Lists', 'my-lists') +
        navLink('import.html', 'fa-download', 'Import Books', 'import') +
        '<p class="sidebar-heading">Libraries</p>' +
        '<span id="shellLibraryShelves"></span>' +
        '<p class="sidebar-heading">Shelves</p>' +
        '<span id="shellStatusShelves"></span>' +
        '<span id="shellGenreShelves"></span>' +
      '</nav>' +
      '<div class="sidebar-user" id="shellSidebarUser">' +
        '<span class="user-avatar" id="shellUserAvatar">?</span>' +
        '<span class="user-meta">' +
          '<strong id="shellUserDisplayName">Loading…</strong>' +
          '<small id="shellUserUsername"></small>' +
        '</span>' +
        '<a href="#" id="shellLogoutLink" title="Logout" aria-label="Logout">' +
          '<i class="fas fa-right-from-bracket"></i>' +
        '</a>' +
      '</div>';

    var form = document.getElementById('shellSearchForm');
    var input = document.getElementById('shellSearch');
    if (form && input) {
      // Sidebar search opens the global Ctrl+K palette (common.js).
      input.readOnly = true;
      input.placeholder = 'Search books, authors…';
      function openPalette(event) {
        event.preventDefault();
        if (FMR && FMR.openGlobalSearch) FMR.openGlobalSearch();
      }
      form.addEventListener('submit', openPalette);
      input.addEventListener('click', openPalette);
      input.addEventListener('focus', openPalette);
    }

    var logout = document.getElementById('shellLogoutLink');
    if (logout && FMR) {
      logout.addEventListener('click', function (event) {
        event.preventDefault();
        FMR.logout();
      });
    }

    loadCounts();
    // Shelf counts follow list changes made on this page
    // (details buttons, floating card actions, My Lists moves).
    if (!render._listsListener) {
      render._listsListener = true;
      var recountTimer = null;
      document.addEventListener('fmr:lists-changed', function () {
        clearTimeout(recountTimer);
        recountTimer = setTimeout(loadCounts, 250);
      });
    }
  }

  function paintUser(user, prof) {
    var nameEl = document.getElementById('shellUserDisplayName');
    if (!nameEl) return;
    prof = prof || {};
    var displayName = ((prof.first_name || '') + ' ' + (prof.last_name || '')).trim() ||
      prof.username ||
      (user && user.email ? user.email.split('@')[0] : 'Reader');
    var username = prof.username ||
      (user && user.email ? user.email.split('@')[0] : '');
    var parts = displayName.split(/\s+/);
    var initials = (parts[0] || '?').charAt(0).toUpperCase();
    if (parts.length > 1) initials += parts[parts.length - 1].charAt(0).toUpperCase();
    document.getElementById('shellUserAvatar').textContent = initials;
    nameEl.textContent = displayName;
    document.getElementById('shellUserUsername').textContent =
      username ? '@' + username : '';
  }

  function loadCounts() {
    if (!FMR || !FMR.sb) {
      var nameEl = document.getElementById('shellUserDisplayName');
      if (nameEl) nameEl.textContent = 'Not connected';
      return;
    }
    var sb = FMR.sb;
    FMR.user().then(function (user) {
      if (!user) return null; // page's requireAuth redirects to login
      FMR.profile(user).then(function (prof) { paintUser(user, prof); });

      var listsP = sb.from('user_reading_lists')
        .select('book_id, list_type, added_at').eq('user_id', user.id);
      var uploadsP = sb.from('user_library_books')
        .select('id, file_type, genre_id, reading_status, is_favorite')
        .eq('user_id', user.id)
        .then(function (res) {
          if (!res.error) return res;
          // Pre-migration database without is_favorite: retry without it.
          return sb.from('user_library_books')
            .select('id, file_type, genre_id, reading_status')
            .eq('user_id', user.id);
        });
      var catalogCountP = sb.from('books')
        .select('id', { count: 'exact', head: true });
      return Promise.all([listsP, uploadsP, catalogCountP, FMR.genres()])
        .then(function (results) {
          var listsRes = results[0], uploadsRes = results[1];
          var countRes = results[2];
          var genres = results[3] || [];

          var catalogEl = document.getElementById('shellCatalogCount');
          if (catalogEl && !countRes.error && countRes.count != null) {
            catalogEl.textContent = countRes.count;
          }
          // Catalog membership deduped like My Library: Favorites
          // plus the most recently added status row per book.
          var membership = {};
          (listsRes.data || []).forEach(function (row) {
            var entry = membership[row.book_id];
            if (!entry) {
              entry = membership[row.book_id] = { lists: {}, statusLatest: '' };
            }
            if (row.list_type === 'favorites') {
              entry.lists.favorites = true;
            } else if (STATUS_LISTS.indexOf(row.list_type) !== -1 &&
                (row.added_at || '') >= entry.statusLatest) {
              STATUS_LISTS.forEach(function (s) { delete entry.lists[s]; });
              entry.lists[row.list_type] = true;
              entry.statusLatest = row.added_at || '';
            }
          });
          var bookIds = Object.keys(membership);
          var booksP = bookIds.length
            ? sb.from('books').select('id, genre_id').in('id', bookIds)
            : Promise.resolve({ data: [], error: null });

          return booksP.then(function (booksRes) {
            var byStatus = {
              favorites: 0, currently_reading: 0, want_to_read: 0, read: 0,
            };
            var byGenre = {};
            bookIds.forEach(function (id) {
              Object.keys(membership[id].lists).forEach(function (type) {
                if (byStatus[type] != null) byStatus[type]++;
              });
            });
            (booksRes.data || []).forEach(function (book) {
              if (book.genre_id) {
                byGenre[book.genre_id] = (byGenre[book.genre_id] || 0) + 1;
              }
            });

            var uploads = uploadsRes.data || [];
            var audiobooks = 0;
            uploads.forEach(function (row) {
              var status = FMR.uploadStatus(row);
              if (byStatus[status] != null) byStatus[status]++;
              if (FMR.uploadIsFavorite(row)) byStatus.favorites++;
              if (row.genre_id) {
                byGenre[row.genre_id] = (byGenre[row.genre_id] || 0) + 1;
              }
              if (row.file_type === 'mp3' || row.file_type === 'm4b') audiobooks++;
            });

            var libEl = document.getElementById('shellLibraryShelves');
            if (libEl) {
              libEl.innerHTML =
                shelfLink('all', 'My Library', 'fa-book-open',
                  bookIds.length + uploads.length) +
                shelfLink('uploads', 'My Uploads', 'fa-file-arrow-up', uploads.length) +
                shelfLink('audiobooks', 'Audiobooks', 'fa-headphones', audiobooks);
            }
            var statusEl = document.getElementById('shellStatusShelves');
            if (statusEl) {
              statusEl.innerHTML = SHELVES.map(function (shelf) {
                return shelfLink(shelf.type, shelf.label, shelf.icon,
                  byStatus[shelf.type] || 0);
              }).join('');
            }
            var genreEl = document.getElementById('shellGenreShelves');
            if (genreEl) {
              var genreShelves = genres
                .filter(function (g) { return byGenre[g.id] > 0; })
                .sort(function (a, b) {
                  return (byGenre[b.id] - byGenre[a.id]) ||
                    String(a.name).localeCompare(String(b.name));
                });
              genreEl.innerHTML = genreShelves.length
                ? '<p class="sidebar-heading">Genres</p>' + genreShelves.map(function (g) {
                    return '<a href="my-library.html?genre=' + g.id + '">' +
                      '<span class="genre-dot" style="background:' +
                        safeColor(g.color) + '"></span> ' +
                      esc(g.name) +
                      '<span class="sidebar-count">' + byGenre[g.id] + '</span></a>';
                  }).join('')
                : '';
            }
          });
        });
    }).catch(function (error) {
      if (window.console) console.error('Library shell counts failed:', error);
    });
  }

  window.FMRLibraryShell = { render: render };
})();
