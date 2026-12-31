// FindMyRead — My Library (Supabase version of my-library.php).
//
// Dark sidebar layout with shelves, merging two kinds of books into one
// cover grid exactly like the PHP page:
//   catalog — books on the user's reading lists (user_reading_lists
//             joined to books, personal cover overrides applied)
//   upload  — the user's own PDF/EPUB/MP3/M4B files
//             (user_library_books + private "library-files" bucket)
//
// Shelf logic (?shelf= / ?genre=, same params as PHP):
//   all (default)  every catalog book on any list (deduped) + all uploads
//   uploads        uploads only        audiobooks  MP3/M4B uploads only
//   favorites / currently_reading / want_to_read / read
//                  catalog books in that list + uploads with that status
//   genre=<id>     catalog books in the genre (on any list) +
//                  uploads classified with that genre
// Search (title/author/genre) and sorting run client-side over the
// loaded library; counts in the sidebar always reflect the whole
// library, like the PHP page.
//
// Card actions: the \u22ee button opens a dropdown menu built on the
// native Popover API (FMR.bindDropdownMenu — top layer, so cards
// can never clip it). Catalog books toggle shelf membership
// (Favorites plus at most one reading status), change/remove cover,
// view details, remove from library. Uploads read/listen, download,
// mark status, classify by genre, change/remove cover, delete.
(function () {
  'use strict';

  var FMR = window.FMR;
  var esc = FMR ? FMR.esc : function (v) { return String(v == null ? '' : v); };

  var SHELVES = {
    all:               { label: 'My Reading',        icon: 'fa-book-open' },
    uploads:           { label: 'My Uploads',        icon: 'fa-file-arrow-up' },
    audiobooks:        { label: 'Audiobooks',        icon: 'fa-headphones' },
    currently_reading: { label: 'Currently Reading', icon: 'fa-book-open' },
    want_to_read:      { label: 'Want to Read',      icon: 'fa-clock' },
    read:              { label: 'Finished',          icon: 'fa-circle-check' },
    favorites:         { label: 'Favorites',         icon: 'fa-heart' },
  };
  var STATUS_META = {
    currently_reading: { label: 'Currently Reading', icon: 'fa-play',     cls: 'status-reading' },
    want_to_read:      { label: 'Want to Read',      icon: 'fa-bookmark', cls: 'status-want' },
    read:              { label: 'Finished',          icon: 'fa-check',    cls: 'status-finished' },
    favorites:         { label: 'Favorite',          icon: 'fa-heart',    cls: 'status-favorite' },
  };
  // Sidebar shelf order and card-menu order, as in my-library.php.
  var SIDEBAR_SHELVES = ['want_to_read', 'currently_reading', 'read', 'favorites'];
  var MENU_STATUSES = ['want_to_read', 'currently_reading', 'read', 'favorites'];
  var CONTENT_TYPES = {
    pdf: 'application/pdf',
    epub: 'application/epub+zip',
    mp3: 'audio/mpeg',
    m4b: 'audio/mp4',
  };

  // ---- State -------------------------------------------------------
  var state = {
    user: null,
    profile: null,
    genres: [],
    catalog: [],        // normalized catalog items (deduped by book)
    uploads: [],        // normalized upload items
    catalogTotal: null, // whole catalog, for the sidebar
    shelf: 'all',
    genreId: 0,
    search: '',
    sort: 'recent',
    loaded: false,
  };

  var shelfParam = FMR ? FMR.qs('shelf') : null;
  if (shelfParam && SHELVES[shelfParam]) state.shelf = shelfParam;
  state.genreId = parseInt(FMR ? FMR.qs('genre') : '0', 10) || 0;
  if (state.genreId > 0) state.shelf = 'all';
  state.search = ((FMR && FMR.qs('q')) || '').trim();
  var sortParam = FMR ? FMR.qs('sort') : null;
  if (['recent', 'title', 'author', 'rating'].indexOf(sortParam) !== -1) {
    state.sort = sortParam;
  }

  // ---- DOM ----------------------------------------------------------
  function $(id) { return document.getElementById(id); }
  var els = {
    sidebarNav: $('sidebarNav'),
    libraryShelves: $('libraryShelves'),
    statusShelves: $('statusShelves'),
    genreShelves: $('genreShelves'),
    catalogCount: $('catalogCount'),
    userAvatar: $('userAvatar'),
    userDisplayName: $('userDisplayName'),
    userUsername: $('userUsername'),
    logoutLink: $('logoutLink'),
    shelfTitle: $('shelfTitle'),
    summary: $('librarySummary'),
    content: $('libraryContent'),
    sidebarSearch: $('librarySearch'),
    topbarSearch: $('topbarSearch'),
    sortSelect: $('sortSelect'),
    filterButton: $('filterButton'),
    openUpload: $('openUpload'),
    uploadModal: $('uploadModal'),
    uploadForm: $('uploadForm'),
    bookFile: $('bookFile'),
    bookFileLabel: $('bookFileLabel'),
    uploadTitle: $('uploadBookTitle'),
    uploadAuthor: $('uploadBookAuthor'),
    uploadGenre: $('uploadGenre'),
    uploadStatus: $('uploadStatus'),
    uploadSubmit: $('uploadSubmit'),
    closeUpload: $('closeUpload'),
    closeUploadX: $('closeUploadX'),
    uploadProgressWrap: $('uploadProgressWrap'),
    uploadProgressText: $('uploadProgressText'),
  };

  // ---- Small helpers --------------------------------------------------
  function toast(message, type) { if (FMR) FMR.toast(message, type); }

  function safeColor(color) {
    return /^#[0-9a-f]{3,8}$/i.test(color || '') ? color : '#f97316';
  }

  function isAudio(item) {
    return item.file_type === 'mp3' || item.file_type === 'm4b';
  }

  function formatFileSize(bytes) {
    bytes = Number(bytes) || 0;
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
    if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
    return bytes + ' B';
  }

  function randomName() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '');
    if (window.crypto && crypto.getRandomValues) {
      var bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.prototype.map.call(bytes, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    }
    return Date.now().toString(16) + Math.random().toString(16).slice(2);
  }

  function dbId(id) {
    return (typeof id === 'string' && /^\d+$/.test(id)) ? Number(id) : id;
  }

  function genreName(item) {
    if (item.genre_name) return item.genre_name;
    var genre = state.genres.filter(function (g) {
      return Number(g.id) === Number(item.genre_id);
    })[0];
    return genre ? genre.name : '';
  }

  function genreColor(item) {
    if (item.genre_color) return safeColor(item.genre_color);
    var genre = state.genres.filter(function (g) {
      return Number(g.id) === Number(item.genre_id);
    })[0];
    return safeColor(genre && genre.color);
  }

  function updateUrl() {
    var params = new URLSearchParams();
    if (state.genreId > 0) params.set('genre', String(state.genreId));
    else if (state.shelf !== 'all') params.set('shelf', state.shelf);
    if (state.search) params.set('q', state.search);
    if (state.sort !== 'recent') params.set('sort', state.sort);
    var query = params.toString();
    window.history.replaceState(null, '',
      'my-library.html' + (query ? '?' + query : ''));
  }

  // ---- Loading ---------------------------------------------------------
  var loadToken = 0;

  function normalizeCatalog(book, membership) {
    return {
      kind: 'catalog',
      id: book.id,
      title: book.title || '',
      author: book.author || '',
      isbn: book.isbn || '',
      cover_url: book.cover_image_url || null,
      has_custom_cover: !!book.has_custom_cover,
      average_rating: Number(book.average_rating) || 0,
      genre_id: book.genre_id || null,
      genre_name: (book.genre && book.genre.name) || '',
      genre_color: (book.genre && book.genre.color) || '',
      lists: membership.lists,               // { list_type: added_at }
      primary_status: membership.primary,    // most recently added list
      added_at: membership.latest || '',
    };
  }

  function normalizeUpload(row) {
    return {
      kind: 'upload',
      id: row.id,
      title: row.title || '',
      author: row.author || '',
      original_filename: row.original_filename || '',
      storage_path: row.storage_path,
      file_type: row.file_type,
      file_size: row.file_size || 0,
      genre_id: row.genre_id || null,
      genre_name: (row.genre && row.genre.name) || '',
      genre_color: (row.genre && row.genre.color) || '',
      // Favorite is independent of status (is_favorite flag; legacy
      // reading_status='favorites' reads as favorite + want_to_read).
      reading_status: FMR.uploadStatus(row),
      is_favorite: FMR.uploadIsFavorite(row),
      _legacyFavorite: row.reading_status === 'favorites',
      finished_at: row.finished_at || null,
      progress_percent: Math.max(0, Math.min(100, Number(row.progress_percent) || 0)),
      cover_path: row.cover_path || null,
      cover_url: row._coverUrl || null,
      average_rating: 0,
      added_at: row.added_at || '',
    };
  }

  function loadData() {
    var token = ++loadToken;
    var sb = FMR.sb;
    var uid = state.user.id;

    var listsP = sb.from('user_reading_lists')
      .select('book_id, list_type, added_at').eq('user_id', uid);
    var uploadsP = sb.from('user_library_books')
      .select('*, genre:genres(name,color)')
      .eq('user_id', uid).order('added_at', { ascending: false });
    var catalogCountP = sb.from('books')
      .select('id', { count: 'exact', head: true });
    return Promise.all([listsP, uploadsP, catalogCountP, FMR.genres()])
      .then(function (results) {
        if (token !== loadToken) return null;
        var listsRes = results[0], uploadsRes = results[1];
        var countRes = results[2];
        state.genres = results[3] || [];
        if (listsRes.error) FMR.fail(listsRes.error, 'Could not load your reading lists.');
        if (uploadsRes.error) FMR.fail(uploadsRes.error, 'Could not load your uploaded books.');
        state.catalogTotal = countRes.error ? null : countRes.count;
        // Membership per catalog book: the favorites row (if any)
        // plus the most recently added STATUS row. Legacy duplicate
        // status rows are ignored, so a book shows on Favorites and
        // exactly one status shelf.
        var membership = {};
        (listsRes.data || []).forEach(function (row) {
          var entry = membership[row.book_id];
          if (!entry) {
            entry = membership[row.book_id] = {
              lists: {}, primary: 'want_to_read', latest: '', statusLatest: '',
            };
          }
          if ((row.added_at || '') >= entry.latest) entry.latest = row.added_at || '';
          if (row.list_type === 'favorites') {
            entry.lists.favorites = row.added_at || '';
          } else if ((row.added_at || '') >= entry.statusLatest) {
            ['want_to_read', 'currently_reading', 'read'].forEach(function (s) {
              delete entry.lists[s];
            });
            entry.lists[row.list_type] = row.added_at || '';
            entry.primary = row.list_type;
            entry.statusLatest = row.added_at || '';
          }
        });
        Object.keys(membership).forEach(function (id) {
          var entry = membership[id];
          if (!entry.statusLatest && entry.lists.favorites) entry.primary = 'favorites';
        });
        var bookIds = Object.keys(membership);

        var booksP = bookIds.length
          ? sb.from('books').select('*, genre:genres(name,color)').in('id', bookIds)
          : Promise.resolve({ data: [], error: null });

        return booksP.then(function (booksRes) {
          if (token !== loadToken) return null;
          if (booksRes.error) FMR.fail(booksRes.error, 'Could not load your saved books.');
          var books = booksRes.data || [];
          var uploadRows = uploadsRes.data || [];
          return FMR.applyCoverOverrides(books).then(function () {
            return Promise.all(uploadRows.map(function (row) {
              return FMR.uploadCoverUrl(row).then(function (url) {
                row._coverUrl = url;
              });
            }));
          }).then(function () {
            if (token !== loadToken) return null;
            state.catalog = books.map(function (book) {
              return normalizeCatalog(book, membership[book.id] ||
                { lists: {}, primary: 'want_to_read', latest: '' });
            });
            state.uploads = uploadRows.map(normalizeUpload);
            state.loaded = true;
            fillGenreSelects();
            renderAll();
            return true;
          });
        });
      })
      .catch(function (error) {
        if (token === loadToken) FMR.fail(error, 'Could not load your library.');
        return null;
      });
  }

  // ---- Counts ------------------------------------------------------------
  function counts() {
    var byStatus = { favorites: 0, currently_reading: 0, want_to_read: 0, read: 0 };
    var byGenre = {}; // genre_id -> count
    var audiobooks = 0;
    state.catalog.forEach(function (item) {
      Object.keys(item.lists).forEach(function (type) {
        if (byStatus[type] != null) byStatus[type]++;
      });
      if (item.genre_id) byGenre[item.genre_id] = (byGenre[item.genre_id] || 0) + 1;
    });
    state.uploads.forEach(function (item) {
      if (byStatus[item.reading_status] != null) byStatus[item.reading_status]++;
      if (item.is_favorite) byStatus.favorites++;
      if (item.genre_id) byGenre[item.genre_id] = (byGenre[item.genre_id] || 0) + 1;
      if (isAudio(item)) audiobooks++;
    });
    return {
      byStatus: byStatus,
      byGenre: byGenre,
      libraryTotal: state.catalog.length + state.uploads.length,
      uploadsTotal: state.uploads.length,
      audiobooksTotal: audiobooks,
    };
  }

  // ---- Sidebar -------------------------------------------------------------
  function shelfLink(shelf, label, icon, count, active) {
    var href = shelf === 'all' ? 'my-library.html'
      : 'my-library.html?shelf=' + shelf;
    return '<a href="' + href + '" data-shelf-link="' + shelf + '"' +
      (active ? ' class="active"' : '') + '>' +
      '<i class="fas ' + icon + '"></i> ' + esc(label) +
      '<span class="sidebar-count">' + count + '</span></a>';
  }

  function renderSidebar() {
    var c = counts();
    els.catalogCount.textContent = state.catalogTotal == null ? '' : state.catalogTotal;

    els.libraryShelves.innerHTML =
      shelfLink('all', 'My Library', 'fa-book-open', c.libraryTotal,
        state.shelf === 'all' && !state.genreId) +
      shelfLink('uploads', 'My Uploads', 'fa-file-arrow-up', c.uploadsTotal,
        state.shelf === 'uploads') +
      shelfLink('audiobooks', 'Audiobooks', 'fa-headphones', c.audiobooksTotal,
        state.shelf === 'audiobooks');

    els.statusShelves.innerHTML = SIDEBAR_SHELVES.map(function (type) {
      return shelfLink(type, SHELVES[type].label, SHELVES[type].icon,
        c.byStatus[type] || 0, state.shelf === type && !state.genreId);
    }).join('');

    // Genre shelves: only genres with items, most books first (PHP order).
    var genreShelves = state.genres
      .filter(function (g) { return c.byGenre[g.id] > 0; })
      .sort(function (a, b) {
        return (c.byGenre[b.id] - c.byGenre[a.id]) ||
          String(a.name).localeCompare(String(b.name));
      });
    els.genreShelves.innerHTML = genreShelves.length
      ? '<p class="sidebar-heading">Genres</p>' + genreShelves.map(function (g) {
          return '<a href="my-library.html?genre=' + g.id + '" data-genre-link="' + g.id + '"' +
            (state.genreId === Number(g.id) ? ' class="active"' : '') + '>' +
            '<span class="genre-dot" style="background:' + safeColor(g.color) + '"></span> ' +
            esc(g.name) +
            '<span class="sidebar-count">' + c.byGenre[g.id] + '</span></a>';
        }).join('')
      : '';
  }

  function renderUser() {
    var prof = state.profile || {};
    var displayName = ((prof.first_name || '') + ' ' + (prof.last_name || '')).trim() ||
      prof.username ||
      (state.user && state.user.email ? state.user.email.split('@')[0] : 'Reader');
    var username = prof.username ||
      (state.user && state.user.email ? state.user.email.split('@')[0] : '');
    var parts = displayName.split(/\s+/);
    var initials = (parts[0] || '?').charAt(0).toUpperCase();
    if (parts.length > 1) initials += parts[parts.length - 1].charAt(0).toUpperCase();
    els.userAvatar.textContent = initials;
    els.userDisplayName.textContent = displayName;
    els.userUsername.textContent = username ? '@' + username : '';
  }

  // ---- Filtering / sorting ---------------------------------------------------
  function visibleItems() {
    var items = [];
    if (state.genreId > 0) {
      items = state.catalog.filter(function (i) {
        return Number(i.genre_id) === state.genreId;
      }).concat(state.uploads.filter(function (i) {
        return Number(i.genre_id) === state.genreId;
      }));
    } else if (state.shelf === 'uploads') {
      items = state.uploads.slice();
    } else if (state.shelf === 'audiobooks') {
      items = state.uploads.filter(isAudio);
    } else if (STATUS_META[state.shelf]) {
      items = state.catalog.filter(function (i) {
        return !!i.lists[state.shelf];
      }).concat(state.uploads.filter(function (i) {
        return state.shelf === 'favorites' ? i.is_favorite
          : i.reading_status === state.shelf;
      }));
    } else { // all
      items = state.catalog.concat(state.uploads);
    }

    if (state.search) {
      var needle = state.search.toLowerCase();
      items = items.filter(function (i) {
        return [i.title, i.author, genreName(i), i.isbn || '', i.original_filename || '']
          .join(' ').toLowerCase().indexOf(needle) !== -1;
      });
    }

    var byTitle = function (a, b) {
      return String(a.title).localeCompare(String(b.title), undefined,
        { sensitivity: 'base' });
    };
    items.sort(function (a, b) {
      if (state.sort === 'title') return byTitle(a, b);
      if (state.sort === 'author') {
        return String(a.author || '').localeCompare(String(b.author || ''),
          undefined, { sensitivity: 'base' }) || byTitle(a, b);
      }
      if (state.sort === 'rating') {
        return (b.average_rating - a.average_rating) || byTitle(a, b);
      }
      return String(b.added_at).localeCompare(String(a.added_at)) || byTitle(a, b);
    });
    return items;
  }

  function displayStatus(item) {
    if (item.kind === 'upload') {
      return state.shelf === 'favorites' && item.is_favorite
        ? 'favorites' : item.reading_status;
    }
    if (STATUS_META[state.shelf] && item.lists[state.shelf]) return state.shelf;
    return STATUS_META[item.primary_status] ? item.primary_status : 'want_to_read';
  }

  // ---- Cards -------------------------------------------------------------------
  function genreChip(item) {
    var name = genreName(item);
    if (!name) return '';
    return '<span class="cover-genre-chip" style="background:' + genreColor(item) +
      '" title="' + esc(name) + '">' + esc(name) + '</span>';
  }

  function genreOptions(selectedId) {
    return '<option value=""' + (!selectedId ? ' selected' : '') + '>No genre</option>' +
      state.genres.map(function (g) {
        return '<option value="' + g.id + '"' +
          (Number(selectedId) === Number(g.id) ? ' selected' : '') + '>' +
          esc(g.name) + '</option>';
      }).join('');
  }

  // Status menu items shared by catalog/upload menus: Want to
  // Read / Currently Reading / Finished, current checkmarked.
  // actionName/dataAttr differ per kind (toggle-list vs
  // upload-status).
  function statusMenuItems(actionName, dataAttr, currentType, id) {
    var icons = { want_to_read: 'fa-bookmark', currently_reading: 'fa-book-open', read: 'fa-circle-check' };
    return '<div class="fmr-menu-label">Reading status</div>' +
      ['want_to_read', 'currently_reading', 'read'].map(function (type) {
        var current = currentType === type;
        return '<button type="button" role="menuitem" class="fmr-menu-item' +
          (current ? ' is-current' : '') + '" data-action="' + actionName + '"' +
          ' data-id="' + esc(id) + '" ' + dataAttr + '="' + type + '"' +
          ' aria-pressed="' + current + '">' +
          '<i class="fas ' + icons[type] + '"></i> ' +
          esc(FMR.LIST_LABELS[type] || type) +
          '<i class="fas fa-check fmr-menu-check"></i></button>';
      }).join('');
  }

  function catalogMenu(item) {
    var status = ['want_to_read', 'currently_reading', 'read'].filter(function (t) {
      return item.lists[t];
    })[0] || null;
    var fav = !!item.lists.favorites;
    return '<a role="menuitem" class="fmr-menu-item is-primary" href="book-details.html?id=' +
        esc(item.id) + '"><i class="fas fa-eye"></i> View details</a>' +
      '<div class="fmr-menu-divider"></div>' +
      statusMenuItems('toggle-list', 'data-list', status, item.id) +
      '<button type="button" role="menuitem" class="fmr-menu-item' + (fav ? ' is-current' : '') +
        '" data-action="toggle-list" data-id="' + esc(item.id) +
        '" data-list="favorites" aria-pressed="' + fav + '">' +
        '<i class="fas fa-heart"></i> ' +
        (fav ? 'On Favorites' : 'Add to Favorites') +
        '<i class="fas fa-check fmr-menu-check"></i></button>' +
      '<div class="fmr-menu-divider"></div>' +
      '<button type="button" role="menuitem" class="fmr-menu-item" data-change-cover data-kind="catalog"' +
        ' data-id="' + esc(item.id) + '" data-title="' + esc(item.title) + '"' +
        ' data-author="' + esc(item.author) + '">' +
        '<i class="fas fa-image"></i> Change cover</button>' +
      (item.has_custom_cover
        ? '<button type="button" role="menuitem" class="fmr-menu-item" data-action="remove-cover"' +
          ' data-kind="catalog" data-id="' + esc(item.id) + '">' +
          '<i class="fas fa-image"></i> Remove my cover</button>'
        : '') +
      '<button type="button" role="menuitem" class="fmr-menu-item is-danger" data-action="remove-catalog"' +
        ' data-id="' + esc(item.id) + '" data-title="' + esc(item.title) + '">' +
        '<i class="fas fa-trash"></i> Remove from library</button>';
  }

  function uploadMenu(item, openUrl) {
    var audio = isAudio(item);
    return '<a role="menuitem" class="fmr-menu-item is-primary" href="' + openUrl + '">' +
        '<i class="fas ' + (audio ? 'fa-headphones' : 'fa-book-open') + '"></i> ' +
        (audio
          ? (item.progress_percent > 0 ? 'Continue listening' : 'Listen now')
          : (item.progress_percent > 0 ? 'Continue reading' : 'Read now')) +
        '</a>' +
      '<button type="button" role="menuitem" class="fmr-menu-item" data-action="download-upload"' +
        ' data-id="' + esc(item.id) + '">' +
        '<i class="fas fa-download"></i> Download file</button>' +
      '<div class="fmr-menu-divider"></div>' +
      statusMenuItems('upload-status', 'data-status', item.reading_status, item.id) +
      '<button type="button" role="menuitem" class="fmr-menu-item' +
        (item.is_favorite ? ' is-current' : '') +
        '" data-action="upload-favorite" data-id="' + esc(item.id) + '"' +
        ' aria-pressed="' + !!item.is_favorite + '">' +
        '<i class="fas fa-heart"></i> ' +
        (item.is_favorite ? 'On Favorites' : 'Add to Favorites') +
        '<i class="fas fa-check fmr-menu-check"></i></button>' +
      '<label class="fmr-menu-genre"><i class="fas fa-tag"></i> Genre' +
        '<select class="upload-genre-select" data-id="' + esc(item.id) + '"' +
        ' aria-label="Classify by genre">' + genreOptions(item.genre_id) +
        '</select></label>' +
      '<div class="fmr-menu-divider"></div>' +
      '<button type="button" role="menuitem" class="fmr-menu-item" data-change-cover data-kind="upload"' +
        ' data-id="' + esc(item.id) + '" data-title="' + esc(item.title) + '"' +
        ' data-author="' + esc(item.author) + '">' +
        '<i class="fas fa-image"></i> Change cover</button>' +
      (item.cover_path
        ? '<button type="button" role="menuitem" class="fmr-menu-item" data-action="remove-cover"' +
          ' data-kind="upload" data-id="' + esc(item.id) + '">' +
          '<i class="fas fa-image"></i> Remove cover</button>'
        : '') +
      '<button type="button" role="menuitem" class="fmr-menu-item is-danger" data-action="delete-upload"' +
        ' data-id="' + esc(item.id) + '" data-title="' + esc(item.title) + '">' +
        '<i class="fas fa-trash"></i> Delete from library</button>';
  }

  function menuId(item) {
    return 'lib-menu-' + item.kind + '-' +
      String(item.id).replace(/[^a-zA-Z0-9_-]/g, '-');
  }

  function cardHtml(item) {
    var status = STATUS_META[displayStatus(item)];
    var genre = genreName(item);
    var statusTitle = status.label + (genre ? ' · ' + genre : '');
    var cover, openUrl, middle = '';

    if (item.kind === 'upload') {
      var audio = isAudio(item);
      openUrl = (audio ? 'listen.html?id=' : 'reader.html?id=') + encodeURIComponent(item.id);
      cover =
        '<a class="card-cover upload-cover" href="' + openUrl + '" title="' +
          (audio ? 'Listen to ' : 'Read ') + esc(item.title) + '">' +
          (item.cover_url
            ? '<img src="' + esc(item.cover_url) + '" alt="Cover of ' + esc(item.title) +
              '" loading="lazy" onerror="this.remove()">'
            : '') +
          '<span class="cover-placeholder"><i class="fas ' +
            (audio ? 'fa-headphones' : (item.file_type === 'pdf' ? 'fa-file-pdf' : 'fa-book-open')) +
            '"></i></span>' +
          '<span class="file-badge">' + esc(String(item.file_type).toUpperCase()) + '</span>' +
          genreChip(item) +
          (!item.cover_url
            ? '<span class="cover-caption"><strong>' + esc(item.title.toUpperCase()) +
              '</strong><small>' + esc((item.author || '').toUpperCase()) + '</small></span>'
            : '') +
          '<span class="read-overlay"><i class="fas ' + (audio ? 'fa-play' : 'fa-book-open') +
            '"></i> ' + (audio ? 'Listen' : 'Read') + '</span>' +
        '</a>';
      middle =
        '<div class="upload-progress" title="' + Math.round(item.progress_percent) + '% ' +
          (audio ? 'listened' : 'read') + '">' +
          '<span style="width: ' + item.progress_percent + '%"></span></div>';
    } else {
      openUrl = 'book-details.html?id=' + encodeURIComponent(item.id);
      cover =
        '<a class="card-cover" href="' + openUrl + '">' +
          (item.cover_url
            ? '<img src="' + esc(item.cover_url) + '" alt="' + esc(item.title) +
              '" loading="lazy" onerror="this.remove()">'
            : '') +
          '<span class="cover-placeholder"><i class="fas fa-book"></i></span>' +
          genreChip(item) +
          '<span class="cover-caption"><strong>' + esc(item.title.toUpperCase()) +
            '</strong><small>' + esc((item.author || '').toUpperCase()) + '</small></span>' +
        '</a>';
      middle = '<div class="card-status-bar ' + status.cls + '"></div>';
    }

    var authorLine = esc(item.author || 'Unknown author');
    if (item.kind === 'upload') {
      authorLine += ' · <span class="progress-pct">' +
        Math.round(item.progress_percent) + '%</span>';
    } else if (item.average_rating > 0) {
      authorLine += ' · ★ ' + item.average_rating.toFixed(1);
    }

    var titleAttr = item.title +
      (item.kind === 'upload' ? ' (' + formatFileSize(item.file_size) + ')' : '') +
      (genre ? ' · ' + genre : '');

    return '<article class="library-card">' + cover + middle +
      '<div class="card-footer">' +
        '<span class="card-status ' + status.cls + '" title="' + esc(statusTitle) + '">' +
          '<i class="fas ' + status.icon + '"></i></span>' +
        '<span class="card-meta">' +
          '<a class="card-title" href="' + openUrl + '" title="' + esc(titleAttr) + '">' +
            esc(item.title) + '</a>' +
          '<span class="card-author">' + authorLine + '</span>' +
        '</span>' +
        '<button type="button" class="menu-toggle" data-card-actions' +
          ' data-kind="' + item.kind + '" data-id="' + esc(item.id) + '"' +
          ' popovertarget="' + menuId(item) + '"' +
          ' aria-label="Book actions" aria-haspopup="menu" aria-expanded="false">' +
          '<i class="fas fa-ellipsis-vertical"></i></button>' +
        '<div class="fmr-dropdown" id="' + menuId(item) + '" popover="auto"' +
          ' role="menu" aria-label="Actions for ' + esc(item.title) + '">' +
          (item.kind === 'upload' ? uploadMenu(item, openUrl) : catalogMenu(item)) +
        '</div>' +
      '</div></article>';
  }

  // ---- Main render --------------------------------------------------------------
  function emptyHtml() {
    var c = counts();
    var heading, text, actions;
    var uploadBtn = '<button type="button" class="empty-action" data-open-upload>' +
      '<i class="fas fa-file-arrow-up"></i> Upload a book or audiobook</button>';
    var browseBtn = '<a class="empty-action secondary" href="books.html">' +
      '<i class="fas fa-plus"></i> Browse books to add</a>';
    if (state.search) {
      heading = 'No books match your search';
      text = 'Nothing in this shelf matches "' + state.search + '". ' +
        'Clear the search to see everything here again.';
      actions = '<button type="button" class="empty-action" id="clearSearch">' +
        '<i class="fas fa-xmark"></i> Clear search</button>';
    } else if (state.shelf === 'audiobooks' && c.audiobooksTotal === 0) {
      heading = 'No audiobooks yet';
      text = 'Upload an MP3 or M4B audiobook and listen to it right here ' +
        'in your personal library.';
      actions = uploadBtn;
    } else if (state.shelf === 'uploads' && c.uploadsTotal === 0) {
      heading = 'No uploaded books yet';
      text = 'Upload a PDF or EPUB to read, or an MP3 or M4B audiobook to listen, ' +
        'right here in your personal library.';
      actions = uploadBtn;
    } else if (c.libraryTotal === 0) {
      heading = 'Your library is empty';
      text = 'Upload a PDF, EPUB, MP3 or M4B to read or listen here, or add catalog ' +
        'books to Want to Read, Currently Reading, Finished or Favorites.';
      actions = uploadBtn + browseBtn;
    } else if (state.genreId > 0) {
      heading = 'No books in this genre yet';
      text = 'Books from your library in this genre will appear here. ' +
        'Browse the catalog to add some.';
      actions = browseBtn;
    } else {
      var hints = {
        want_to_read: 'Books you plan to read next belong on this shelf.',
        currently_reading: 'Books you are in the middle of belong on this shelf.',
        read: 'Books you have finished belong on this shelf.',
        favorites: 'Your favorite books belong on this shelf — tap the heart on any book.',
      };
      heading = 'No books on this shelf yet';
      text = hints[state.shelf] || 'Nothing here matches this shelf yet.';
      actions = browseBtn;
    }
    return '<div class="library-empty">' +
      '<i class="fas fa-book-open"></i>' +
      '<h2>' + esc(heading) + '</h2><p>' + esc(text) + '</p>' +
      actions + '</div>';
  }

  function renderMain() {
    FMR.closeMenus();
    var title = SHELVES[state.shelf].label;
    if (state.genreId > 0) {
      var genre = state.genres.filter(function (g) {
        return Number(g.id) === state.genreId;
      })[0];
      if (genre) title = genre.name;
    }
    els.shelfTitle.textContent = 'Library: ' + title;
    document.title = title + ' - My Library - FindMyRead';

    var items = visibleItems();
    els.summary.innerHTML = items.length + ' ' +
      (items.length === 1 ? 'book' : 'books') +
      (state.search
        ? ' matching “' + esc(state.search) + '” · ' +
          '<a href="#" id="clearSearch">clear search</a>'
        : '');
    els.content.innerHTML = items.length
      ? '<section class="book-grid">' + items.map(cardHtml).join('') + '</section>'
      : emptyHtml();
    // Wire each \u22ee button to its popover dropdown (fallback:
    // body-portal menu where Popover API is unavailable).
    els.content.querySelectorAll('[data-card-actions]').forEach(function (btn) {
      var menu = document.getElementById(btn.getAttribute('popovertarget'));
      FMR.bindDropdownMenu(btn, menu, {
        onClick: handleMenuClick,
        onChange: handleMenuChange,
      });
    });
  }

  function renderAll() {
    renderSidebar();
    renderMain();
  }

  function fillGenreSelects() {
    var current = els.uploadGenre.value;
    els.uploadGenre.innerHTML = '<option value="">No genre yet</option>' +
      state.genres.map(function (g) {
        return '<option value="' + g.id + '">' + esc(g.name) + '</option>';
      }).join('');
    els.uploadGenre.value = current;
  }

  // ---- Card dropdown menus -----------------------------------------------------------
  // The \u22ee button's popovertarget opens the card's popover menu
  // (top layer — never clipped by the card). Item actions below;
  // FMR.bindDropdownMenu (common.js) closes after an action.
  function closeMenu() { FMR.closeMenus(); }

  function findCatalog(id) {
    return state.catalog.filter(function (i) { return String(i.id) === String(id); })[0];
  }
  function findUpload(id) {
    return state.uploads.filter(function (i) { return String(i.id) === String(id); })[0];
  }

  function prevMembershipOf(item) {
    var status = null;
    ['want_to_read', 'currently_reading', 'read'].forEach(function (t) {
      if (item.lists[t]) status = t;
    });
    return { favorites: !!item.lists.favorites, status: status };
  }
  function undoCatalogChange(item, prevLists, prevPrimary) {
    return FMR.restoreMembership(dbId(item.id), {
      favorites: !!prevLists.favorites,
      status: ['want_to_read', 'currently_reading', 'read'].filter(function (t) {
        return prevLists[t];
      })[0] || null,
    }).then(function () {
      item.lists = prevLists;
      item.primary_status = prevPrimary;
      if (!state.catalog.some(function (i) { return i === item; })) {
        state.catalog.push(item);
      }
      renderAll();
    });
  }

  function toggleList(item, listType, button) {
    button.disabled = true;
    var member = !!item.lists[listType];
    var prevLists = Object.assign({}, item.lists);
    var prevPrimary = item.primary_status;
    var action = member
      ? FMR.removeFromList(dbId(item.id), listType)
      : FMR.addToList(dbId(item.id), listType, { silent: true });
    action.then(function (ok) {
      if (ok) {
        if (member) {
          delete item.lists[listType];
          if (!Object.keys(item.lists).length) {
            state.catalog = state.catalog.filter(function (i) { return i !== item; });
          } else if (item.primary_status === listType) {
            var remaining = Object.keys(item.lists);
            item.primary_status = remaining.filter(function (t) {
              return t !== 'favorites';
            })[0] || remaining[0];
          }
        } else {
          // Favorites independent; a status replaces other statuses.
          if (listType !== 'favorites') {
            ['want_to_read', 'currently_reading', 'read'].forEach(function (t) {
              delete item.lists[t];
            });
            item.primary_status = listType;
          } else if (!item.primary_status || item.primary_status === 'favorites') {
            item.primary_status = 'favorites';
          }
          item.lists[listType] = new Date().toISOString();
        }
        renderAll();
        FMR.toastUndo(member
          ? 'Removed from ' + (FMR.LIST_LABELS[listType] || listType) + '.'
          : 'Added to ' + (FMR.LIST_LABELS[listType] || listType) + '.',
          function () { return undoCatalogChange(item, prevLists, prevPrimary); });
      } else {
        button.disabled = false;
      }
    });
  }

  function removeCatalog(item) {
    var prevLists = Object.assign({}, item.lists);
    var prevPrimary = item.primary_status;
    FMR.removeFromList(dbId(item.id)).then(function (ok) {
      if (!ok) { toast('Could not remove that book.', 'error'); return; }
      state.catalog = state.catalog.filter(function (i) { return i !== item; });
      renderAll();
      FMR.toastUndo('Removed "' + item.title + '" from your library.',
        function () { return undoCatalogChange(item, prevLists, prevPrimary); });
    });
  }

  function updateUploadRow(item, patch) {
    return FMR.sb.from('user_library_books').update(patch)
      .eq('user_id', state.user.id).eq('id', dbId(item.id))
      .then(function (res) {
        if (res.error) throw res.error;
        return true;
      });
  }

  function setUploadStatus(item, status) {
    if (item.reading_status === status) { closeMenu(); return; }
    var prev = {
      reading_status: item.reading_status,
      finished_at: item.finished_at || null,
      progress_percent: item.progress_percent,
      is_favorite: item.is_favorite,
      _legacyFavorite: item._legacyFavorite,
    };
    var patch = { reading_status: status };
    // Preserve a legacy favorite (reading_status='favorites') into the
    // is_favorite flag when the status changes.
    if (item.is_favorite) patch.is_favorite = true;
    if (status === 'read') {
      patch.finished_at = item.finished_at || new Date().toISOString();
      patch.progress_percent = 100;
    } else {
      patch.finished_at = null;
    }
    updateUploadRow(item, patch).catch(function (error) {
      if (!patch.is_favorite) throw error;
      // is_favorite column not migrated yet: save the status anyway
      // and tell the user the favorite needs the migration SQL.
      var retry = Object.assign({}, patch);
      delete retry.is_favorite;
      return updateUploadRow(item, retry).then(function () {
        toast('Status saved, but keeping Favorites needs the is_favorite ' +
          'migration SQL run in Supabase.', 'error');
      });
    }).then(function () {
      item.reading_status = status;
      item.finished_at = patch.finished_at;
      if (patch.progress_percent != null) item.progress_percent = patch.progress_percent;
      renderAll();
      FMR.toastUndo('Moved "' + item.title + '" to ' +
        (FMR.LIST_LABELS[status] || status) + '.', function () {
          var restore = {
            reading_status: prev._legacyFavorite ? 'favorites' : prev.reading_status,
            finished_at: prev.finished_at,
            progress_percent: prev.progress_percent,
          };
          if (!prev._legacyFavorite) restore.is_favorite = prev.is_favorite;
          return updateUploadRow(item, restore).catch(function (error) {
            if (!('is_favorite' in restore)) throw error;
            delete restore.is_favorite;
            return updateUploadRow(item, restore);
          }).then(function () {
            Object.assign(item, prev);
            renderAll();
          });
        });
    }).catch(function (error) {
      FMR.fail(error, 'Could not update that book.');
    });
  }

  function toggleUploadFavorite(item) {
    var prevFav = item.is_favorite;
    var prevLegacy = item._legacyFavorite;
    var prevStatus = item.reading_status;
    var next = !item.is_favorite;
    function undoFavorite() {
      var restore = { is_favorite: prevFav };
      if (prevLegacy) restore.reading_status = 'favorites';
      return updateUploadRow(item, restore).catch(function (error) {
        if (!prevLegacy) throw error;
        return updateUploadRow(item, { reading_status: 'favorites' });
      }).then(function () {
        item.is_favorite = prevFav;
        item._legacyFavorite = prevLegacy;
        item.reading_status = prevStatus;
        renderAll();
      });
    }
    var patch = { is_favorite: next };
    // Normalize a legacy favorite row to favorite + want_to_read.
    if (item._legacyFavorite) patch.reading_status = item.reading_status;
    updateUploadRow(item, patch).then(function () {
      item.is_favorite = next;
      item._legacyFavorite = false;
      renderAll();
      FMR.toastUndo(next ? 'Added to Favorites.' : 'Removed from Favorites.',
        undoFavorite);
    }).catch(function (error) {
      if (!next && item._legacyFavorite) {
        // No is_favorite column yet: unfavorite by resetting status.
        return updateUploadRow(item, { reading_status: 'want_to_read' })
          .then(function () {
            item.is_favorite = false;
            item._legacyFavorite = false;
            item.reading_status = 'want_to_read';
            renderAll();
            FMR.toastUndo('Removed from Favorites.', undoFavorite);
          });
      }
      FMR.fail(error, 'Could not update Favorites — run the is_favorite ' +
        'migration SQL in Supabase first.');
    });
  }

  function setUploadGenre(item, genreId) {
    FMR.sb.from('user_library_books')
      .update({ genre_id: genreId || null })
      .eq('user_id', state.user.id).eq('id', dbId(item.id))
      .then(function (res) {
        if (res.error) { FMR.fail(res.error, 'Could not save genre.'); renderAll(); return; }
        item.genre_id = genreId || null;
        item.genre_name = '';
        item.genre_color = '';
        toast('Genre saved', 'success');
        renderAll();
      });
  }

  function downloadUpload(item) {
    FMR.signedUrl('library-files', item.storage_path).then(function (url) {
      if (!url) { toast('Could not create a download link for that file.', 'error'); return; }
      var a = document.createElement('a');
      a.href = url;
      a.download = item.original_filename || item.title;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
  }

  function deleteUpload(item) {
    if (!window.confirm('Delete "' + item.title + '" permanently?\n\n' +
        'The uploaded file will be removed from storage. This cannot be undone.')) return;
    FMR.sb.from('user_library_books').delete()
      .eq('user_id', state.user.id).eq('id', dbId(item.id))
      .then(function (res) {
        if (res.error) { FMR.fail(res.error, 'Could not delete that book.'); return null; }
        // Row is gone; storage objects are best-effort cleanup.
        var removals = [];
        if (item.storage_path) {
          removals.push(FMR.sb.storage.from('library-files').remove([item.storage_path]));
        }
        if (item.cover_path) {
          removals.push(FMR.sb.storage.from('covers').remove([item.cover_path]));
        }
        return Promise.all(removals.map(function (p) {
          return p.then(function () {}, function () {});
        }));
      })
      .then(function (done) {
        if (done === null) return;
        state.uploads = state.uploads.filter(function (i) { return i !== item; });
        toast('Book deleted', 'success');
        renderAll();
      });
  }

  // Menu item actions. Return false to keep the menu open;
  // anything else closes it (see FMR.bindDropdownMenu).
  function handleMenuClick(event) {
    // The cover picker handles [data-change-cover] itself
    // (delegated on document); the menu closes behind it.
    if (event.target.closest('[data-change-cover]')) return;
    var button = event.target.closest('[data-action]');
    if (!button) return false;
    var action = button.getAttribute('data-action');
    var id = button.getAttribute('data-id');

    if (action === 'toggle-list') {
      var catalogItem = findCatalog(id);
      if (catalogItem) toggleList(catalogItem, button.getAttribute('data-list'), button);
    } else if (action === 'remove-catalog') {
      var toRemove = findCatalog(id);
      if (toRemove) removeCatalog(toRemove);
    } else if (action === 'upload-status') {
      var uploadItem = findUpload(id);
      if (uploadItem) setUploadStatus(uploadItem, button.getAttribute('data-status'));
    } else if (action === 'upload-favorite') {
      var favItem = findUpload(id);
      if (favItem) toggleUploadFavorite(favItem);
    } else if (action === 'download-upload') {
      var toDownload = findUpload(id);
      if (toDownload) downloadUpload(toDownload);
    } else if (action === 'delete-upload') {
      var toDelete = findUpload(id);
      if (toDelete) deleteUpload(toDelete);
    } else if (action === 'remove-cover') {
      if (window.FMR_COVER_PICKER) {
        window.FMR_COVER_PICKER.removeCover(button.getAttribute('data-kind'), id);
      } else {
        toast('Cover picker is not loaded.', 'error');
      }
    }
  }

  function handleMenuChange(event) {
    var select = event.target.closest('.upload-genre-select');
    if (!select) return;
    var item = findUpload(select.getAttribute('data-id'));
    if (item) setUploadGenre(item, select.value ? Number(select.value) : null);
  }

  // Delegated grid clicks: upload button only. The \u22ee buttons open
  // their popover menus natively via popovertarget (or the portal
  // fallback bound in renderMain); menu item clicks are handled by
  // handleMenuClick through FMR.bindDropdownMenu.
  els.content.addEventListener('click', function (event) {
    if (event.target.closest('.fmr-dropdown')) return;
    var openUploadBtn = event.target.closest('[data-open-upload]');
    if (openUploadBtn) openUploadModal();
  });

  document.addEventListener('click', function (event) {
    if (event.target.id === 'clearSearch') {
      event.preventDefault();
      setSearch('');
    }
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (!els.uploadModal.hidden && !uploadBusy) closeUploadModal();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      els.sidebarSearch.focus();
      els.sidebarSearch.select();
    }
  });

  // A cover changed anywhere (picker save/remove): reload so covers,
  // has_custom_cover and counts are exact.
  window.addEventListener('fmr:cover-changed', function () {
    if (state.user) loadData();
  });

  // ---- Search / sort / shelf switching ----------------------------------------------
  function setSearch(value) {
    state.search = value.trim();
    if (els.sidebarSearch.value !== value) els.sidebarSearch.value = value;
    if (els.topbarSearch.value !== value) els.topbarSearch.value = value;
    updateUrl();
    if (state.loaded) renderMain();
  }
  els.sidebarSearch.addEventListener('input', function () { setSearch(els.sidebarSearch.value); });
  els.topbarSearch.addEventListener('input', function () { setSearch(els.topbarSearch.value); });
  els.filterButton.addEventListener('click', function () { els.topbarSearch.focus(); });

  els.sortSelect.addEventListener('change', function () {
    state.sort = els.sortSelect.value;
    updateUrl();
    if (state.loaded) renderMain();
  });

  // Shelf/genre links keep real hrefs (deep-linkable, like PHP) but
  // switch client-side when clicked normally.
  els.sidebarNav.addEventListener('click', function (event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var shelfLinkEl = event.target.closest('[data-shelf-link]');
    var genreLinkEl = event.target.closest('[data-genre-link]');
    if (!shelfLinkEl && !genreLinkEl) return;
    event.preventDefault();
    if (genreLinkEl) {
      state.genreId = Number(genreLinkEl.getAttribute('data-genre-link')) || 0;
      state.shelf = 'all';
    } else {
      state.shelf = shelfLinkEl.getAttribute('data-shelf-link');
      state.genreId = 0;
    }
    updateUrl();
    if (state.loaded) renderAll();
  });

  els.logoutLink.addEventListener('click', function (event) {
    event.preventDefault();
    if (FMR) FMR.logout();
  });

  // ---- Upload modal -------------------------------------------------------------------
  var uploadBusy = false;
  var autoTitle = '';          // title we prefilled from the filename
  var epubMetaPromise = null;  // cached metadata extraction for chosen file
  var jszipPromise = null;

  function openUploadModal() {
    if (!FMR || !FMR.configured) {
      toast('Supabase is not connected yet — see the setup note at the top of the page.', 'error');
      return;
    }
    els.uploadModal.hidden = false;
  }

  function closeUploadModal() {
    els.uploadModal.hidden = true;
  }

  els.openUpload.addEventListener('click', openUploadModal);
  els.closeUpload.addEventListener('click', function () {
    if (!uploadBusy) closeUploadModal();
  });
  if (els.closeUploadX) {
    els.closeUploadX.addEventListener('click', function () {
      if (!uploadBusy) closeUploadModal();
    });
  }
  els.uploadModal.addEventListener('click', function (event) {
    if (event.target === els.uploadModal && !uploadBusy) closeUploadModal();
  });

  function cleanFilenameTitle(name) {
    return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  }

  function fileExtension(file) {
    var match = /\.([^.]+)$/.exec(file.name || '');
    return match ? match[1].toLowerCase() : '';
  }

  // JSZip is only needed for EPUB metadata; load it lazily and treat
  // any failure as "no metadata" rather than blocking the upload.
  function loadJSZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (!jszipPromise) {
      jszipPromise = new Promise(function (resolve) {
        var script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
        script.onload = function () { resolve(window.JSZip || null); };
        script.onerror = function () { resolve(null); };
        document.head.appendChild(script);
      });
    }
    return jszipPromise;
  }

  function epubMetadata(file) {
    return loadJSZip().then(function (JSZip) {
      if (!JSZip) return null;
      return JSZip.loadAsync(file).then(function (zip) {
        var container = zip.file('META-INF/container.xml');
        if (!container) return null;
        return container.async('string').then(function (xml) {
          var match = /full-path="([^"]+)"/.exec(xml);
          if (!match) return null;
          var opfFile = zip.file(match[1]);
          if (!opfFile) return null;
          return opfFile.async('string');
        }).then(function (opf) {
          if (!opf) return null;
          var pick = function (tag) {
            var m = new RegExp('<dc:' + tag + '[^>]*>([\\s\\S]*?)</dc:' + tag + '>')
              .exec(opf);
            if (!m) return '';
            var area = document.createElement('textarea');
            area.innerHTML = m[1].replace(/<[^>]+>/g, '');
            return area.value.trim();
          };
          return { title: pick('title'), author: pick('creator') };
        });
      });
    }).catch(function () { return null; });
  }

  els.bookFile.addEventListener('change', function () {
    var file = els.bookFile.files[0];
    epubMetaPromise = null;
    if (!file) {
      els.bookFileLabel.textContent = 'Choose a PDF, EPUB, MP3 or M4B file';
      return;
    }
    els.bookFileLabel.textContent = file.name + ' (' + formatFileSize(file.size) + ')';
    if (!els.uploadTitle.value.trim() || els.uploadTitle.value === autoTitle) {
      autoTitle = cleanFilenameTitle(file.name);
      els.uploadTitle.value = autoTitle;
    }
    if (fileExtension(file) === 'epub') {
      epubMetaPromise = epubMetadata(file).then(function (meta) {
        if (!meta) return null;
        if (meta.title &&
            (!els.uploadTitle.value.trim() || els.uploadTitle.value === autoTitle)) {
          els.uploadTitle.value = meta.title.slice(0, 255);
          autoTitle = '';
        }
        if (meta.author && !els.uploadAuthor.value.trim()) {
          els.uploadAuthor.value = meta.author.slice(0, 255);
        }
        return meta;
      });
    }
  });

  // Same magic-byte checks as actions/upload-book.php.
  function validateFile(file, ext) {
    if (['pdf', 'epub', 'mp3', 'm4b'].indexOf(ext) === -1) {
      return Promise.resolve('Only PDF, EPUB, MP3 and M4B files can be added to your library.');
    }
    return file.slice(0, 16).arrayBuffer().then(function (buffer) {
      var b = new Uint8Array(buffer);
      var text = function (from, to) {
        return String.fromCharCode.apply(null, Array.prototype.slice.call(b, from, to));
      };
      if (ext === 'pdf') {
        return text(0, 5) === '%PDF-' ? null : 'That file does not look like a valid PDF.';
      }
      if (ext === 'mp3') {
        var isMp3 = text(0, 3) === 'ID3' ||
          (b.length >= 2 && b[0] === 0xFF && [0xFA, 0xF2].indexOf(b[1] & 0xFE) !== -1);
        return isMp3 ? null : 'That file does not look like a valid MP3.';
      }
      if (ext === 'm4b') {
        return text(4, 8) === 'ftyp' ? null : 'That file does not look like a valid M4B audiobook.';
      }
      // EPUB: a zip (PK) — and, when JSZip is available, it must
      // contain the EPUB mimetype entry, like the PHP check.
      if (!(b[0] === 0x50 && b[1] === 0x4B)) {
        return 'That file does not look like a valid EPUB.';
      }
      return loadJSZip().then(function (JSZip) {
        if (!JSZip) return null;
        return JSZip.loadAsync(file).then(function (zip) {
          return zip.file('mimetype') ? null : 'That file does not look like a valid EPUB.';
        }).catch(function () {
          return 'That file does not look like a valid EPUB.';
        });
      });
    });
  }

  function setUploadBusy(on, message) {
    uploadBusy = on;
    els.uploadSubmit.disabled = on;
    els.closeUpload.disabled = on;
    if (els.closeUploadX) els.closeUploadX.disabled = on;
    els.bookFile.disabled = on;
    els.uploadProgressWrap.hidden = !on;
    if (message) els.uploadProgressText.textContent = message;
    els.uploadSubmit.innerHTML = on
      ? '<i class="fas fa-spinner fa-spin"></i> Uploading…'
      : '<i class="fas fa-plus"></i> Add to My Library';
  }

  els.uploadForm.addEventListener('submit', function (event) {
    event.preventDefault();
    if (uploadBusy) return;
    var file = els.bookFile.files[0];
    if (!file) {
      toast('Choose a PDF, EPUB, MP3 or M4B file to upload.', 'error');
      return;
    }
    var ext = fileExtension(file);
    var isAudioFile = ext === 'mp3' || ext === 'm4b';
    var uploadAttempted = false;

    setUploadBusy(true, 'Checking ' + file.name + '…');
    validateFile(file, ext).then(function (problem) {
      if (problem) throw new Error(problem);
      // Give EPUB metadata a chance to fill blank fields.
      return epubMetaPromise || null;
    }).then(function () {
      var title = els.uploadTitle.value.trim() || cleanFilenameTitle(file.name);
      var author = els.uploadAuthor.value.trim();
      var genreId = els.uploadGenre.value ? Number(els.uploadGenre.value) : null;
      var status = ['want_to_read', 'currently_reading', 'read']
        .indexOf(els.uploadStatus.value) !== -1 ? els.uploadStatus.value : 'want_to_read';
      var favoriteBox = document.getElementById('uploadFavorite');
      var makeFavorite = !!(favoriteBox && favoriteBox.checked);
      var path = state.user.id + '/' + randomName() + '.' + ext;

      setUploadBusy(true, 'Uploading ' + file.name + ' (' + formatFileSize(file.size) + ')…');
      uploadAttempted = true;
      return FMR.sb.storage.from('library-files')
        .upload(path, file, { contentType: CONTENT_TYPES[ext], upsert: false })
        .then(function (up) {
          if (up.error) throw up.error;
          setUploadBusy(true, 'Saving to your library…');
          var row = {
            user_id: state.user.id,
            title: title.slice(0, 255),
            author: author ? author.slice(0, 255) : null,
            original_filename: file.name.slice(0, 255),
            storage_path: path,
            file_type: ext,
            file_size: file.size,
            genre_id: genreId,
            reading_status: status,
            finished_at: status === 'read' ? new Date().toISOString() : null,
            progress_percent: status === 'read' ? 100 : 0,
          };
          if (makeFavorite) row.is_favorite = true;
          return FMR.sb.from('user_library_books').insert(row)
          .select().single().then(function (res) {
            if (res.error && row.is_favorite) {
              // is_favorite not migrated yet: insert without it.
              delete row.is_favorite;
              return FMR.sb.from('user_library_books').insert(row)
                .select().single().then(function (retry) {
                  if (!retry.error) {
                    toast('Added, but Favorites needs the is_favorite ' +
                      'migration SQL run in Supabase.', 'error');
                  }
                  return retry;
                });
            }
            return res;
          }).then(function (res) {
            if (res.error) {
              return FMR.sb.storage.from('library-files').remove([path])
                .then(function () { throw res.error; });
            }
            return title;
          });
        });
    }).then(function (title) {
      setUploadBusy(false);
      els.uploadForm.reset();
      els.bookFileLabel.textContent = 'Choose a PDF, EPUB, MP3 or M4B file';
      autoTitle = '';
      epubMetaPromise = null;
      closeUploadModal();
      toast('"' + title + '" was added to your library. Happy reading!', 'success');
      // PHP redirected to the uploads shelf after adding; do the same
      // so the new book is right there.
      state.shelf = 'uploads';
      state.genreId = 0;
      updateUrl();
      return loadData();
    }).catch(function (error) {
      setUploadBusy(false);
      var message = (error && error.message) || 'The upload failed. Please try again.';
      if (isAudioFile && uploadAttempted) {
        message += ' Large audiobooks can exceed your Supabase project\'s ' +
          'file-size limit (50 MB per file on the free plan by default) — ' +
          'this file is ' + formatFileSize(file.size) + '.';
      }
      toast(message, 'error');
      if (window.console) console.error(error);
    });
  });

  // ---- Init ----------------------------------------------------------------------------
  els.sidebarSearch.value = state.search;
  els.topbarSearch.value = state.search;
  els.sortSelect.value = state.sort;

  if (!FMR || !FMR.configured || !FMR.sb) {
    // common.js already shows the setup banner; render a graceful
    // empty shell instead of redirecting to a login that cannot work.
    els.userDisplayName.textContent = 'Not connected';
    els.userUsername.textContent = '';
    renderSidebar();
    els.shelfTitle.textContent = 'Library: ' + SHELVES[state.shelf].label;
    els.summary.textContent = '';
    els.content.innerHTML =
      '<div class="library-empty"><i class="fas fa-plug"></i>' +
      '<h2>Supabase is not connected yet</h2>' +
      '<p>Connect your Supabase project (see the note at the top of the page) ' +
      'and your library will appear here.</p></div>';
    return;
  }

  FMR.requireAuth().then(function (user) {
    if (!user) return; // redirecting to login.html
    state.user = user;
    return FMR.profile(user).then(function (prof) {
      state.profile = prof;
      renderUser();
      return loadData();
    });
  });
})();
