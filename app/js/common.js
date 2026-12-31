// FindMyRead shared helpers: Supabase client, auth, site chrome
// (navbar/footer matching the PHP version), toasts, book cards,
// cover overrides and reading-list actions.
//
// Load order on every page:
//   js/config.js
//   https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js
//   js/common.js
//   (optional) js/cover-picker.js
//   js/<page>.js
(function () {
  'use strict';

  var cfg = window.FMR_CONFIG || {};
  var configured = !!cfg.SUPABASE_URL && cfg.SUPABASE_URL.indexOf('PASTE_') !== 0
    && !!cfg.SUPABASE_ANON_KEY && cfg.SUPABASE_ANON_KEY.indexOf('PASTE_') !== 0;

  var sb = null;
  if (configured && window.supabase && window.supabase.createClient) {
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function qs(name) {
    return new URLSearchParams(window.location.search).get(name);
  }

  // ---- Theme (night/day) ---------------------------------------
  // The inline <head> script on every page sets data-theme before
  // paint; this keeps it in sync and wires the toggle buttons.
  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light'
      ? 'light' : 'dark';
  }
  function paintThemeToggles() {
    var light = currentTheme() === 'light';
    document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
      btn.innerHTML = '<i class="fas fa-' + (light ? 'moon' : 'sun') + '"></i>';
      btn.setAttribute('aria-label', light ? 'Switch to night mode' : 'Switch to day mode');
      btn.title = light ? 'Night mode' : 'Day mode';
    });
  }
  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('fmr-theme', theme); } catch (e) { /* private mode */ }
    paintThemeToggles();
  }
  function toggleTheme() {
    setTheme(currentTheme() === 'light' ? 'dark' : 'light');
  }
  function themeToggleButton() {
    return '<button type="button" class="theme-toggle" data-theme-toggle ' +
      'aria-label="Switch theme"></button>';
  }
  // Pages without the shared navbar (My Library, reader, listen)
  // get the toggle injected into their own top bar.
  function injectThemeToggle() {
    var host = document.querySelector('.library-topbar, .reader-topbar');
    if (host && !host.querySelector('[data-theme-toggle]')) {
      var wrap = document.createElement('span');
      wrap.innerHTML = themeToggleButton();
      host.appendChild(wrap.firstChild);
    }
    paintThemeToggles();
  }
  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-theme-toggle]')) toggleTheme();
  });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectThemeToggle);
  } else {
    injectThemeToggle();
  }

  // toast(message, type, opts): opts {actionLabel, onAction, duration}
  // adds an action button (e.g. Undo) and keeps the toast up longer.
  function toast(message, type, opts) {
    opts = opts || {};
    var box = document.getElementById('fmrToasts');
    if (!box) {
      box = document.createElement('div');
      box.id = 'fmrToasts';
      box.className = 'fmr-toasts';
      box.setAttribute('aria-live', 'polite');
      document.body.appendChild(box);
    }
    var el = document.createElement('div');
    el.className = 'fmr-toast' + (type ? ' fmr-toast-' + type : '');
    el.setAttribute('role', 'status');
    var text = document.createElement('span');
    text.className = 'fmr-toast-text';
    text.textContent = message;
    el.appendChild(text);
    var dismissed = false;
    var timer = null;
    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      if (timer) clearTimeout(timer);
      el.classList.remove('show');
      setTimeout(function () { el.remove(); }, 300);
    }
    if (opts.actionLabel && typeof opts.onAction === 'function') {
      var action = document.createElement('button');
      action.type = 'button';
      action.className = 'fmr-toast-action';
      action.textContent = opts.actionLabel;
      action.addEventListener('click', function () {
        action.disabled = true;
        Promise.resolve()
          .then(opts.onAction)
          .then(dismiss)
          .catch(function () { action.disabled = false; });
      });
      el.appendChild(action);
    }
    box.appendChild(el);
    setTimeout(function () { el.classList.add('show'); }, 10);
    timer = setTimeout(dismiss, opts.duration ||
      (opts.actionLabel ? 8000 : 4200));
    return dismiss;
  }

  // Success toast with an Undo button. undoFn restores the previous
  // state; a confirmation/error toast follows the undo attempt.
  function toastUndo(message, undoFn) {
    return toast(message, 'success', {
      actionLabel: 'Undo',
      onAction: function () {
        return Promise.resolve().then(undoFn).then(function () {
          toast('Undone.', 'success');
        }).catch(function (err) {
          fail(err, 'Could not undo that change.');
          throw err;
        });
      },
    });
  }

  // Consistent empty state: icon, one line on what belongs here, and
  // one clear action (href link or button with data attributes).
  function emptyState(opts) {
    opts = opts || {};
    var action = '';
    if (opts.actionLabel && opts.actionHref) {
      action = '<a href="' + esc(opts.actionHref) +
        '" class="btn btn-primary mt-3">' +
        (opts.actionIcon ? '<i class="fas ' + esc(opts.actionIcon) + '"></i> ' : '') +
        esc(opts.actionLabel) + '</a>';
    } else if (opts.actionLabel) {
      action = '<button type="button" class="btn btn-primary mt-3" ' +
        (opts.actionAttrs || '') + '>' +
        (opts.actionIcon ? '<i class="fas ' + esc(opts.actionIcon) + '"></i> ' : '') +
        esc(opts.actionLabel) + '</button>';
    }
    return '<div class="fmr-empty fmr-empty-state">' +
      '<i class="fas ' + esc(opts.icon || 'fa-book-open') + '" aria-hidden="true"></i>' +
      '<h3>' + esc(opts.title || 'Nothing here yet') + '</h3>' +
      (opts.text ? '<p class="text-secondary">' + esc(opts.text) + '</p>' : '') +
      action + '</div>';
  }

  // Skeleton placeholder cards while a grid loads.
  function skeletonCards(count) {
    var n = Math.max(1, Math.min(12, count || 6));
    var cards = '';
    for (var i = 0; i < n; i++) {
      cards += '<div class="fmr-skeleton-card"><div class="fmr-skeleton-cover"></div>' +
        '<div class="fmr-skeleton-line"></div>' +
        '<div class="fmr-skeleton-line short"></div></div>';
    }
    return '<div class="fmr-skeletons" role="status" aria-label="Loading">' +
      cards + '</div>';
  }

  function fail(error, fallback) {
    var message = (error && error.message) || fallback || 'Something went wrong.';
    toast(message, 'error');
    if (window.console) console.error(error);
    return null;
  }

  function showSetupBanner() {
    if (document.getElementById('fmrSetup')) return;
    var banner = document.createElement('div');
    banner.id = 'fmrSetup';
    banner.className = 'fmr-setup';
    banner.innerHTML =
      '<strong>Almost there — Supabase is not connected yet.</strong>' +
      '<span>Create a project at supabase.com, run <code>supabase/schema.sql</code> in its SQL Editor, ' +
      'then paste your Project URL and anon key into <code>app/js/config.js</code> and reload. ' +
      'Full steps are in <code>app/README.md</code>.</span>';
    document.body.insertBefore(banner, document.body.firstChild);
  }

  // ---- Auth ---------------------------------------------------
  var userPromise = null;
  function user() {
    if (!sb) return Promise.resolve(null);
    if (!userPromise) {
      userPromise = sb.auth.getSession().then(function (res) {
        return (res.data && res.data.session && res.data.session.user) || null;
      }).catch(function () { return null; });
    }
    return userPromise;
  }

  function requireAuth() {
    return user().then(function (u) {
      if (!u) {
        var next = window.location.pathname.split('/').pop() + window.location.search;
        window.location.href = 'login.html?next=' + encodeURIComponent(next);
        return null;
      }
      return u;
    });
  }

  function profile(u) {
    if (!sb || !u) return Promise.resolve(null);
    return sb.from('profiles').select('*').eq('id', u.id).maybeSingle()
      .then(function (res) {
        if (res.data) return res.data;
        // Profile row missing (e.g. trigger not installed): create it.
        var meta = u.user_metadata || {};
        var row = {
          id: u.id,
          username: meta.username || (u.email || 'reader').split('@')[0],
          first_name: meta.first_name || null,
          last_name: meta.last_name || null,
          reading_preferences: meta.reading_preferences || {},
        };
        return sb.from('profiles').insert(row).select().single()
          .then(function (ins) { return ins.data || row; });
      })
      .catch(function () { return null; });
  }

  function logout() {
    if (!sb) { window.location.href = 'index.html'; return; }
    sb.auth.signOut().then(function () { window.location.href = 'index.html'; });
  }

  // Synchronous session hint from Supabase's localStorage token, so
  // public pages can pick guest navbar vs sidebar before paint and
  // protected pages can bounce guests without a sidebar flash. The
  // real check is still getSession() via user().
  function hasSessionHint() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (!/^sb-.*-auth-token$/.test(key || '')) continue;
        var raw = localStorage.getItem(key);
        if (!raw) continue;
        var parsed = JSON.parse(raw);
        var session = parsed && parsed.currentSession ? parsed.currentSession : parsed;
        if (session && (session.access_token || session.refresh_token)) return true;
      }
    } catch (e) { /* private mode / malformed token */ }
    return false;
  }

  var PROTECTED_PAGES = [
    'dashboard.html', 'my-library.html', 'reading-lists.html',
    'analytics.html', 'recommendations.html', 'profile.html',
    'import.html', 'reader.html', 'listen.html',
  ];
  function currentPage() {
    return window.location.pathname.split('/').pop() || 'index.html';
  }
  if (sb && sb.auth.onAuthStateChange) {
    sb.auth.onAuthStateChange(function (event) {
      if (event === 'SIGNED_OUT') {
        userPromise = null;
        membershipPromise = null;
        membershipCache = null;
        // Never stay on a protected page after signing out.
        if (PROTECTED_PAGES.indexOf(currentPage()) !== -1) {
          window.location.href = 'index.html';
        }
      }
    });
  }

  // ---- Site chrome ---------------------------------------------
  // Normal navbar = guest chrome. Guests may only see Home, Books
  // and Genres (plus Login/Register); every account feature lives
  // behind the sidebar shown after login. A signed-in user who
  // lands here anyway (index.html?stay=1) gets Dashboard + Logout.
  var NAV = [
    ['index.html', 'fa-home', 'Home'],
    ['books.html', 'fa-book', 'Books'],
    ['books.html?view=genres', 'fa-tags', 'Genres'],
  ];

  function renderChrome(active) {
    var navHost = document.getElementById('site-nav');
    var footHost = document.getElementById('site-footer');
    var page = active || window.location.pathname.split('/').pop() || 'index.html';
    // Active nav item is an href, not just a page: Genres lives on
    // books.html?view=genres (and a single genre is books.html?genre=id),
    // so pathname-only matching highlighted Books on the Genres page.
    // My Lists lives under My Library now, so it highlights that.
    var params = new URLSearchParams(window.location.search);
    var activeHref = page;
    if (page === 'books.html'
        && (params.get('view') === 'genres' || params.get('genre'))) {
      activeHref = 'books.html?view=genres';
    } else if (page === 'reading-lists.html') {
      activeHref = 'my-library.html';
    }

    function links(items) {
      return items.map(function (item) {
        var isActive = item[0] === activeHref;
        return '<a href="' + item[0] + '" class="nav-link' + (isActive ? ' active' : '') + '">' +
          '<i class="fas ' + item[1] + '"></i> ' + item[2] + '</a>';
      }).join('');
    }

    function paint(u, prof) {
      if (navHost) {
        var right = u
          ? '<a href="dashboard.html" class="nav-link">' +
              '<i class="fas fa-tachometer-alt"></i> Dashboard</a>' +
            '<a href="#" class="nav-link" id="navLogout">' +
              '<i class="fas fa-sign-out-alt"></i> Logout</a>'
          : '<a href="login.html" class="nav-link' + (page === 'login.html' ? ' active' : '') + '">' +
              '<i class="fas fa-sign-in-alt"></i> Login</a>' +
            '<a href="register.html" class="nav-link nav-cta' + (page === 'register.html' ? ' active' : '') + '">' +
              '<i class="fas fa-user-plus"></i> Sign Up</a>';
        navHost.innerHTML =
          '<nav class="navbar"><div class="nav-container">' +
            '<a href="index.html" class="nav-brand"><i class="fas fa-book-open"></i><span>FindMyRead</span></a>' +
            '<div class="nav-menu" id="navMenu">' + links(NAV) + right + '</div>' +
            themeToggleButton() +
            '<div class="nav-toggle" id="navToggle" role="button" aria-label="Menu"><span class="bar"></span><span class="bar"></span><span class="bar"></span></div>' +
          '</div></nav>';
        var toggle = document.getElementById('navToggle');
        var menu = document.getElementById('navMenu');
        if (toggle && menu) toggle.addEventListener('click', function () {
          menu.classList.toggle('active');
          toggle.classList.toggle('active');
        });
        paintThemeToggles();
        var out = document.getElementById('navLogout');
        if (out) out.addEventListener('click', function (e) { e.preventDefault(); logout(); });
      }
      if (footHost) {
        var account = u
          ? '<li><a href="dashboard.html">Dashboard</a></li>' +
            '<li><a href="#" id="footerLogout">Logout</a></li>'
          : '<li><a href="login.html">Login</a></li><li><a href="register.html">Sign Up</a></li>';
        footHost.innerHTML =
          '<footer class="footer"><div class="footer-container"><div class="footer-content">' +
            '<div class="footer-section"><h3>FindMyRead</h3>' +
              '<p>Discover your next favorite book with our intelligent recommendation system. Join thousands of readers who have found their perfect match.</p>' +
              '<div class="social-links">' +
                '<a href="https://www.facebook.com/yabsira.yitagesu" title="Facebook"><i class="fab fa-facebook"></i></a>' +
                '<a href="#" title="Twitter"><i class="fab fa-twitter"></i></a>' +
                '<a href="https://www.instagram.com/nilu20207?igsh=MXhmaHZmcXdlZzlmYQ==" title="Instagram"><i class="fab fa-instagram"></i></a>' +
                '<a href="#" title="LinkedIn"><i class="fab fa-linkedin"></i></a>' +
              '</div></div>' +
            '<div class="footer-section"><h4>Quick Links</h4><ul>' +
              '<li><a href="index.html">Home</a></li><li><a href="books.html">Browse Books</a></li>' +
              '<li><a href="books.html?view=genres">Genres</a></li></ul></div>' +
            '<div class="footer-section"><h4>Account</h4><ul>' + account + '</ul></div>' +
            '<div class="footer-section"><h4>Support</h4><ul>' +
              '<li><a href="index.html">About Us</a></li><li><a href="index.html">Contact</a></li>' +
              '<li><a href="index.html">Privacy Policy</a></li>' +
              '<li><a href="index.html">Terms of Service</a></li></ul></div>' +
          '</div>' +
          '<div class="footer-bottom"><p>&copy; 2024 FindMyRead. All rights reserved. | Built with ❤️ for book lovers everywhere</p></div>' +
          '</div></footer>';
        var footOut = document.getElementById('footerLogout');
        if (footOut) footOut.addEventListener('click', function (e) {
          e.preventDefault(); logout();
        });
      }
    }

    paint(null, null);
    return user().then(function (u) {
      if (!u) return null;
      return profile(u).then(function (prof) { paint(u, prof); return u; });
    });
  }

  // Public pages that exist in both worlds (books, book-details):
  // guests get the normal navbar + footer and view-only content;
  // signed-in users get the library sidebar. The localStorage hint
  // (mirrored pre-paint by an inline <head> script setting
  // html.fmr-guest / html.fmr-auth) picks the chrome immediately,
  // then getSession() confirms and corrects if the hint was stale.
  // Returns a promise for the user (or null for guests).
  function applyPublicChrome(active, shellKey) {
    var hintAuth = hasSessionHint();
    var shellRendered = false;
    function paintGuest() {
      document.documentElement.classList.remove('fmr-auth');
      document.documentElement.classList.add('fmr-guest');
      document.body.classList.add('guest-mode');
      document.body.classList.remove('auth-mode');
      var sidebar = document.getElementById('librarySidebar');
      if (sidebar) sidebar.innerHTML = '';
      renderChrome(active);
    }
    function paintAuth() {
      document.documentElement.classList.remove('fmr-guest');
      document.documentElement.classList.add('fmr-auth');
      document.body.classList.add('auth-mode');
      document.body.classList.remove('guest-mode');
      var navHost = document.getElementById('site-nav');
      var footHost = document.getElementById('site-footer');
      if (navHost) navHost.innerHTML = '';
      if (footHost) footHost.innerHTML = '';
      if (!shellRendered && window.FMRLibraryShell) {
        shellRendered = true;
        window.FMRLibraryShell.render(shellKey);
      }
    }
    if (hintAuth) paintAuth(); else paintGuest();
    return user().then(function (u) {
      if (u && !hintAuth) paintAuth();
      if (!u && hintAuth) paintGuest();
      return u;
    });
  }

  // ---- Formatting ----------------------------------------------
  function stars(rating) {
    var r = Number(rating) || 0;
    var out = '';
    for (var i = 1; i <= 5; i++) {
      if (r >= i) out += '<i class="fas fa-star"></i>';
      else if (r >= i - 0.5) out += '<i class="fas fa-star-half-alt"></i>';
      else out += '<i class="far fa-star"></i>';
    }
    return out;
  }

  var LIST_LABELS = {
    want_to_read: 'Want to Read',
    currently_reading: 'Currently Reading',
    read: 'Finished',
    favorites: 'Favorites',
  };

  // ---- Storage / covers -----------------------------------------
  var signedCache = {};
  function signedUrl(bucket, path, expiresIn) {
    if (!sb || !path) return Promise.resolve(null);
    var key = bucket + ':' + path;
    if (signedCache[key]) return Promise.resolve(signedCache[key]);
    return sb.storage.from(bucket).createSignedUrl(path, expiresIn || 3600)
      .then(function (res) {
        var url = res.data && res.data.signedUrl;
        if (url) signedCache[key] = url;
        return url || null;
      })
      .catch(function () { return null; });
  }

  // Swap in the signed-in user's personal cover overrides for catalog
  // books (user_book_covers), like applyCoverOverrides() in the PHP app.
  // Mutates rows: cover_image_url -> signed URL, has_custom_cover flag.
  function applyCoverOverrides(books, idKey) {
    idKey = idKey || 'id';
    if (!sb || !books || !books.length) return Promise.resolve(books);
    return user().then(function (u) {
      if (!u) return books;
      var ids = books.map(function (b) { return b[idKey]; }).filter(Boolean);
      if (!ids.length) return books;
      return sb.from('user_book_covers').select('book_id, cover_path')
        .eq('user_id', u.id).in('book_id', ids)
        .then(function (res) {
          var byId = {};
          (res.data || []).forEach(function (row) { byId[row.book_id] = row.cover_path; });
          return Promise.all(books.map(function (book) {
            var path = byId[book[idKey]];
            if (!path) return null;
            return signedUrl('covers', path).then(function (url) {
              if (url) { book.cover_image_url = url; book.has_custom_cover = true; }
            });
          })).then(function () { return books; });
        });
    }).catch(function () { return books; });
  }

  function uploadCoverUrl(row) {
    if (!row || !row.cover_path) return Promise.resolve(null);
    return signedUrl('covers', row.cover_path);
  }

  // ---- Genres ----------------------------------------------------
  var genresPromise = null;
  var genresErrorShown = false;
  function genres() {
    if (!sb) return Promise.resolve([]);
    if (!genresPromise) {
      genresPromise = sb.from('genres').select('*').order('name')
        .then(function (res) {
          if (res.error) throw res.error;
          var rows = res.data || [];
          // Never cache an empty/failed result: a transient error
          // (e.g. permissions not granted yet) must not blank every
          // genre surface for the rest of the page's life.
          if (!rows.length) genresPromise = null;
          return rows;
        })
        .catch(function (err) {
          genresPromise = null;
          if (window.console) console.error('Could not load genres:', err);
          if (!genresErrorShown) {
            genresErrorShown = true;
            toast('Could not load genres: ' +
              ((err && err.message) || 'unknown error'), 'error');
          }
          return [];
        });
    }
    return genresPromise;
  }

  // ---- Reading lists ----------------------------------------------
  // Favorites is independent: a catalog book may be in Favorites AND
  // exactly one reading status (want_to_read / currently_reading /
  // read), never two statuses at once. Adding 'favorites' touches no
  // status row; adding a status replaces other status rows but keeps
  // the favorites row. Update-or-insert + delete-others (not an upsert
  // on a conflict target) so it works before and after the schema's
  // partial unique index is applied.
  // opts.silent suppresses the toast (callers with their own message).
  var STATUS_LISTS = ['want_to_read', 'currently_reading', 'read'];
  // Sidebar shelf counts / other surfaces refresh on this event.
  function notifyListsChanged() {
    try {
      document.dispatchEvent(new CustomEvent('fmr:lists-changed'));
    } catch (e) { /* older browser: counts refresh on next page */ }
  }
  // A duplicate-key failure here almost always means the database
  // still has the old unique(user_id, book_id) constraint, which
  // blocks Favorites + a status together. Say so plainly instead
  // of showing a raw Postgres message (or looking like a dead button).
  function listWriteError(err) {
    var msg = String((err && err.message) || '');
    if ((err && err.code === '23505') || /duplicate key|unique constraint/i.test(msg)) {
      toast('Could not save: your database still blocks a book being in ' +
        'Favorites and a reading status at the same time. Run the corrected ' +
        'Favorites/status SQL in Supabase, then try again.', 'error');
      if (window.console) console.error(err);
      return;
    }
    fail(err, 'Could not update your reading status.');
  }
  function addToList(bookId, listType, opts) {
    return requireAuth().then(function (u) {
      if (!u) return false;
      return sb.from('user_reading_lists')
        .select('id, list_type').eq('user_id', u.id).eq('book_id', bookId)
        .then(function (res) {
          if (res.error) throw res.error;
          var rows = res.data || [];
          var exact = rows.filter(function (r) { return r.list_type === listType; })[0];
          // Rows this add replaces: other statuses when adding a status;
          // nothing when adding Favorites. Legacy duplicate favorites
          // rows beyond the first are cleaned up too.
          var replaced = listType === 'favorites'
            ? rows.filter(function (r) { return r.list_type === 'favorites' && r !== exact; })
            : rows.filter(function (r) {
                return STATUS_LISTS.indexOf(r.list_type) !== -1 && r.list_type !== listType;
              });
          var keep = exact || (listType === 'favorites' ? null : replaced[0] || null);
          var write;
          if (exact) {
            write = Promise.resolve({ error: null });
          } else if (keep) {
            write = sb.from('user_reading_lists')
              .update({ list_type: listType, added_at: new Date().toISOString() })
              .eq('id', keep.id);
          } else {
            write = sb.from('user_reading_lists')
              .insert({ user_id: u.id, book_id: bookId, list_type: listType });
          }
          return write.then(function (wres) {
            if (wres.error) throw wres.error;
            var others = replaced.filter(function (r) { return r !== keep; });
            if (!others.length) return null;
            return sb.from('user_reading_lists').delete()
              .in('id', others.map(function (r) { return r.id; }));
          });
        })
        .then(function (res) {
          if (res && res.error) throw res.error;
          noteMembership(bookId, listType, true);
          notifyListsChanged();
          if (!opts || !opts.silent) {
            toast('Added to ' + (LIST_LABELS[listType] || listType) + '.', 'success');
          }
          return true;
        })
        .catch(function (err) { listWriteError(err); return false; });
    });
  }

  // Uploads: favorite is the is_favorite flag, independent of the
  // reading status. Legacy rows stored reading_status='favorites';
  // those read as favorite + want_to_read until next status change
  // writes is_favorite=true with the chosen status.
  function uploadIsFavorite(row) {
    return !!(row && (row.is_favorite || row.reading_status === 'favorites'));
  }
  function uploadStatus(row) {
    var s = row && row.reading_status;
    return STATUS_LISTS.indexOf(s) !== -1 ? s : 'want_to_read';
  }

  function removeFromList(bookId, listType) {
    return user().then(function (u) {
      if (!u) return false;
      var query = sb.from('user_reading_lists').delete()
        .eq('user_id', u.id).eq('book_id', bookId);
      if (listType) query = query.eq('list_type', listType);
      return query.then(function (res) {
        if (res.error) { listWriteError(res.error); return false; }
        noteMembership(bookId, listType, false);
        notifyListsChanged();
        return true;
      });
    });
  }

  // Membership cache for card state: {bookId: {favorites, status}}.
  // Loaded once per page; add/remove keep it in sync.
  var membershipPromise = null;
  var membershipCache = null;
  function listMembership() {
    if (!sb) return Promise.resolve({});
    if (!membershipPromise) {
      membershipPromise = user().then(function (u) {
        if (!u) return {};
        return sb.from('user_reading_lists')
          .select('book_id, list_type, added_at').eq('user_id', u.id)
          .then(function (res) {
            var map = {};
            (res.data || []).forEach(function (row) {
              var e = map[row.book_id] ||
                (map[row.book_id] = { favorites: false, status: null, _at: '' });
              if (row.list_type === 'favorites') e.favorites = true;
              else if (STATUS_LISTS.indexOf(row.list_type) !== -1 &&
                  (row.added_at || '') >= e._at) {
                e.status = row.list_type;
                e._at = row.added_at || '';
              }
            });
            membershipCache = map;
            return map;
          });
      }).catch(function () { return {}; });
    }
    return membershipPromise;
  }
  function noteMembership(bookId, listType, added) {
    if (!membershipCache) return;
    var e = membershipCache[bookId] ||
      (membershipCache[bookId] = { favorites: false, status: null, _at: '' });
    if (!listType) { e.favorites = false; e.status = null; }
    else if (listType === 'favorites') e.favorites = added;
    else e.status = added ? listType : (e.status === listType ? null : e.status);
  }

  // Exact membership snapshot/restore for Undo: favorites flag plus
  // the one reading status. Restore clears all rows, then re-adds
  // the status and the favorite, so the result matches the snapshot
  // exactly (never two statuses, favorite independent).
  function membershipSnapshot(bookId) {
    return listMembership().then(function (map) {
      var e = map[bookId] || {};
      return { favorites: !!e.favorites, status: e.status || null };
    });
  }
  function restoreMembership(bookId, prev) {
    prev = prev || { favorites: false, status: null };
    return removeFromList(bookId).then(function (ok) {
      if (!ok) throw new Error('Could not restore that book.');
      var chain = Promise.resolve(true);
      if (prev.status) {
        chain = chain.then(function () {
          return addToList(bookId, prev.status, { silent: true });
        });
      }
      if (prev.favorites) {
        chain = chain.then(function () {
          return addToList(bookId, 'favorites', { silent: true });
        });
      }
      return chain.then(function (done) {
        if (!done) throw new Error('Could not restore that book.');
        return true;
      });
    });
  }

  // ---- Central menu system (ONE portal menu site-wide) ------------
  // Every dropdown (My Library card menu, floating hover status
  // menu, My Reading Lists status/more menus) goes through
  // FMR.openMenu(button, menuEl, {onClick, onChange, onClose}).
  //
  // Why a portal: menus used to stay inside their card. Cards have
  // overflow:hidden covers and a hover transform, which makes the
  // card the containing block for position:fixed descendants — so
  // "fixed" menus were clipped by the cover/scroll column and
  // positioned relative to the card, not the viewport (cut off at
  // the screen edge, misaligned). Worse, .menu-dropdown kept a
  // display:block class after positioning, so closed menus stayed
  // visible and two menus showed at once. Moving the menu element
  // to <body> while open, with a single tracked open menu, fixes
  // clipping, alignment and the multiple-open bug together.
  //
  // Item clicks are delegated here (the menu is no longer inside
  // the page container, so container delegation cannot see them):
  // opts.onClick(event) runs for clicks inside the menu, then the
  // menu closes unless the handler returns false. Clicks on a
  // <select>/<label>/<input> inside the menu never close it (the
  // genre picker stays usable); opts.onChange(event) runs on
  // change events inside the menu. Outside click, Escape, scroll
  // (outside the menu) and resize close it. Clicking the same
  // button again toggles it closed.

  // Pure clamp: given anchor rect, menu size and viewport, returns
  // fixed-position coords fully inside the viewport (8px margin),
  // right edge aligned to the anchor's right edge, flipping above
  // the anchor when there is more room there. maxHeight is capped
  // to the space on the chosen side (menu scrolls internally).
  function clampMenuPosition(anchor, menu, viewport) {
    var margin = 8, gap = 6;
    var width = Math.min(menu.width, viewport.width - margin * 2);
    var left = anchor.right - width;
    left = Math.max(margin, Math.min(left, viewport.width - width - margin));
    var spaceBelow = viewport.height - margin - (anchor.bottom + gap);
    var spaceAbove = anchor.top - gap - margin;
    var top, maxHeight;
    if (menu.height > spaceBelow && spaceAbove > spaceBelow) {
      maxHeight = Math.min(menu.height, spaceAbove);
      top = anchor.top - gap - maxHeight;
    } else {
      maxHeight = Math.min(menu.height, spaceBelow);
      top = anchor.bottom + gap;
    }
    maxHeight = Math.max(80, maxHeight);
    top = Math.max(margin, Math.min(top, viewport.height - maxHeight - margin));
    return { left: left, top: top, width: width, maxHeight: maxHeight };
  }

  var menuState = null; // {button, menu, parent, next, wasHidden, opts}

  function closeMenus() {
    // Native popover dropdowns (top layer) close too, so a
    // re-render never leaves a menu floating over new content.
    document.querySelectorAll('.fmr-dropdown').forEach(function (menu) {
      if (menu.matches && menu.matches(':popover-open') &&
          typeof menu.hidePopover === 'function') {
        try { menu.hidePopover(); } catch (e) { /* already closed */ }
      }
    });
    if (!menuState) return;
    var state = menuState;
    menuState = null;
    var menu = state.menu;
    menu.classList.remove('fmr-menu-portal');
    menu.classList.remove('fmr-menu-fixed');
    ['position', 'left', 'top', 'right', 'bottom', 'width',
     'maxWidth', 'maxHeight', 'overflowY', 'visibility'].forEach(function (prop) {
      menu.style[prop] = '';
    });
    menu.hidden = state.wasHidden;
    if (state.parent && state.parent.isConnected) {
      state.parent.insertBefore(menu, state.next || null);
    } else if (menu.parentNode) {
      menu.parentNode.removeChild(menu);
    }
    if (state.button) state.button.setAttribute('aria-expanded', 'false');
    if (state.opts && state.opts.onClose) state.opts.onClose();
  }

  function openMenu(button, menu, opts) {
    if (!button || !menu) return false;
    if (menuState && menuState.button === button) {
      closeMenus();
      return false;
    }
    closeMenus();
    var state = {
      button: button,
      menu: menu,
      parent: menu.parentNode,
      next: menu.nextSibling,
      wasHidden: !!menu.hidden,
      opts: opts || {},
    };
    menuState = state;
    menu.hidden = false;
    menu.classList.add('fmr-menu-portal');
    document.body.appendChild(menu);
    // Measure at natural size (scrollWidth catches content wider
    // than the CSS min-width, e.g. the genre select row — measuring
    // only the border box used to clamp with too small a width and
    // the menu spilled past the right edge).
    menu.style.visibility = 'hidden';
    menu.style.width = 'auto';
    menu.style.maxWidth = (window.innerWidth - 16) + 'px';
    menu.style.maxHeight = 'none';
    var rect = menu.getBoundingClientRect();
    var pos = clampMenuPosition(button.getBoundingClientRect(), {
      width: Math.max(rect.width, menu.scrollWidth || 0, 210),
      height: Math.max(rect.height, menu.scrollHeight || 0),
    }, { width: window.innerWidth, height: window.innerHeight });
    menu.style.left = pos.left + 'px';
    menu.style.top = pos.top + 'px';
    menu.style.width = pos.width + 'px';
    menu.style.maxHeight = pos.maxHeight + 'px';
    menu.style.overflowY = 'auto';
    menu.style.visibility = '';
    button.setAttribute('aria-expanded', 'true');
    return true;
  }

  function isMenuOpenFor(button) {
    return !!(menuState && menuState.button === button);
  }

  // Delegated menu item clicks/changes + outside dismissal. Bound
  // once here; page code never adds its own menu listeners.
  document.addEventListener('click', function (e) {
    if (!menuState) return;
    if (menuState.menu.contains(e.target)) {
      // Native controls inside the menu (genre select) must stay
      // usable: never close, never run the item handler.
      if (e.target.closest('select, input, textarea, label')) return;
      var keepOpen = false;
      if (menuState.opts.onClick) {
        keepOpen = menuState.opts.onClick(e) === false;
      }
      if (!keepOpen && e.target.closest('a, button')) closeMenus();
      return;
    }
    if (menuState.button && menuState.button.contains(e.target)) return;
    closeMenus();
  });
  document.addEventListener('change', function (e) {
    if (!menuState || !menuState.menu.contains(e.target)) return;
    if (menuState.opts.onChange) menuState.opts.onChange(e);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeMenus();
  });
  document.addEventListener('scroll', function (e) {
    if (!menuState) return;
    // Scrolling inside the menu itself is fine; page scroll closes.
    if (e.target && e.target.nodeType === 1 &&
        menuState.menu.contains(e.target)) return;
    closeMenus();
  }, true);
  window.addEventListener('resize', function () { closeMenus(); });

  // Back-compat shim: position an already-visible menu in place.
  // New code uses openMenu (portal). Kept for any stray callers.
  function positionMenu(menu, anchorEl) {
    if (!menu || !anchorEl) return;
    menu.style.position = 'fixed';
    menu.style.right = 'auto';
    menu.style.bottom = 'auto';
    menu.style.visibility = 'hidden';
    var rect = menu.getBoundingClientRect();
    var pos = clampMenuPosition(anchorEl.getBoundingClientRect(),
      { width: Math.max(rect.width, menu.scrollWidth || 0, 210),
        height: Math.max(rect.height, menu.scrollHeight || 0) },
      { width: window.innerWidth, height: window.innerHeight });
    menu.style.left = pos.left + 'px';
    menu.style.top = pos.top + 'px';
    menu.style.width = pos.width + 'px';
    menu.style.maxHeight = pos.maxHeight + 'px';
    menu.style.overflowY = 'auto';
    menu.style.visibility = '';
  }

  // ---- Dropdown menus (native Popover API) -------------------------
  // My Library \u22ee menus and My Reading Lists status/more menus are
  // real dropdowns again, but built on the Popover API: the menu
  // element carries popover="auto" and the button popovertarget, so
  // the browser renders it in the TOP LAYER — card overflow:hidden,
  // hover transforms and scroll columns can never clip or collapse
  // it (the old in-card menu opened as a thin clipped bar). On the
  // toggle event we position it fixed: right-aligned to its button,
  // below if it fits else above, clamped 8px inside the viewport,
  // ~240px wide, max-height with internal scroll. popover="auto"
  // gives one-open-at-a-time, outside-click and Escape dismissal
  // natively. Browsers without popover support fall back to the
  // body-portal menu above (FMR.openMenu), feature-detected in
  // bindDropdownMenu.
  //
  // Pages render <button popovertarget="unique-id"> + <div
  // class="fmr-dropdown" id="unique-id" popover="auto">items</div>
  // and call FMR.bindDropdownMenu(button, menu, {onClick, onChange})
  // after each render. Item clicks run onClick then close unless it
  // returns false; clicks on select/label/input never close (genre
  // picker stays usable, its native dropdown opens above the
  // popover); change runs onChange then closes.
  var supportsPopover = typeof HTMLElement !== 'undefined' &&
    'popover' in HTMLElement.prototype &&
    typeof HTMLElement.prototype.showPopover === 'function';

  function dropdownButtonFor(menu) {
    if (menu._fmrButton && menu._fmrButton.isConnected) return menu._fmrButton;
    if (!menu.id) return null;
    return document.querySelector(
      '[popovertarget="' + menu.id.replace(/"/g, '') + '"]');
  }

  function positionDropdown(menu) {
    var button = dropdownButtonFor(menu);
    if (!button) return;
    var width = Math.min(248, window.innerWidth - 16);
    menu.style.width = width + 'px';
    menu.style.maxWidth = (window.innerWidth - 16) + 'px';
    menu.style.maxHeight = 'none';
    menu.style.visibility = 'hidden';
    var height = Math.max(menu.getBoundingClientRect().height,
      menu.scrollHeight || 0);
    var pos = clampMenuPosition(button.getBoundingClientRect(),
      { width: width, height: height },
      { width: window.innerWidth, height: window.innerHeight });
    menu.style.left = pos.left + 'px';
    menu.style.top = pos.top + 'px';
    menu.style.right = 'auto';
    menu.style.bottom = 'auto';
    menu.style.margin = '0';
    menu.style.maxHeight = pos.maxHeight + 'px';
    menu.style.overflowY = 'auto';
    menu.style.visibility = '';
    button.setAttribute('aria-expanded', 'true');
  }

  // toggle does not bubble; capture on document catches every menu.
  document.addEventListener('toggle', function (e) {
    var menu = e.target;
    if (!menu.classList || !menu.classList.contains('fmr-dropdown')) return;
    if (e.newState === 'open') {
      positionDropdown(menu);
    } else {
      var button = dropdownButtonFor(menu);
      if (button) button.setAttribute('aria-expanded', 'false');
      if (menu._fmrOpts && menu._fmrOpts.onClose) menu._fmrOpts.onClose();
    }
  }, true);

  function closeDropdown(menu) {
    if (menu && typeof menu.hidePopover === 'function' &&
        menu.matches && menu.matches(':popover-open')) {
      try { menu.hidePopover(); } catch (e) { /* already closed */ }
    }
  }

  // Item clicks/changes inside an open popover dropdown.
  document.addEventListener('click', function (e) {
    var menu = e.target.closest && e.target.closest('.fmr-dropdown');
    if (!menu || !supportsPopover) return;
    if (!(menu.matches && menu.matches(':popover-open'))) return;
    if (e.target.closest('select, input, textarea, label')) return;
    var opts = menu._fmrOpts || {};
    var keepOpen = false;
    if (opts.onClick) keepOpen = opts.onClick(e) === false;
    if (!keepOpen && e.target.closest('a, button')) closeDropdown(menu);
  });
  document.addEventListener('change', function (e) {
    var menu = e.target.closest && e.target.closest('.fmr-dropdown');
    if (!menu || !supportsPopover) return;
    if (!(menu.matches && menu.matches(':popover-open'))) return;
    var opts = menu._fmrOpts || {};
    if (opts.onChange) opts.onChange(e);
    closeDropdown(menu);
  });
  // Page scroll / resize: the anchor moves, so close (scrolling
  // inside the menu itself is fine).
  document.addEventListener('scroll', function (e) {
    if (e.target && e.target.nodeType === 1 &&
        e.target.closest && e.target.closest('.fmr-dropdown')) return;
    document.querySelectorAll('.fmr-dropdown').forEach(closeDropdown);
  }, true);
  window.addEventListener('resize', function () {
    document.querySelectorAll('.fmr-dropdown').forEach(closeDropdown);
  });

  function bindDropdownMenu(button, menu, opts) {
    if (!button || !menu) return;
    menu._fmrButton = button;
    menu._fmrOpts = opts || {};
    if (supportsPopover) {
      if (menu.id) button.setAttribute('popovertarget', menu.id);
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
      return;
    }
    // Fallback: no Popover API — body-portal fixed menu.
    button.removeAttribute('popovertarget');
    menu.removeAttribute('popover');
    if (button._fmrDropdownBound) return;
    button._fmrDropdownBound = true;
    button.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openMenu(button, menu, menu._fmrOpts || {});
    });
  }

  // ---- Book cards ---------------------------------------------------
  // book: row from books (optionally with genre:{name,color} embed and
  // cover overrides already applied). opts: {loggedIn, reason, match,
  // allowCoverChange (default false — library books only)}
  function bookCard(book, opts) {
    opts = opts || {};
    var cover = book.cover_image_url
      ? '<img src="' + esc(book.cover_image_url) + '" alt="' + esc(book.title) + '" loading="lazy">'
      : '<i class="fas fa-book"></i>';
    var genreChip = book.genre && book.genre.name
      ? '<span class="genre-chip" style="background:' + esc(book.genre.color || '#f97316') + '">' +
          esc(book.genre.name) + '</span>'
      : '';
    var reason = opts.reason
      ? '<p class="book-reason"><i class="fas fa-magic"></i> ' + esc(opts.reason) + '</p>' : '';
    var match = opts.match != null
      ? '<span class="match-badge">' + Math.round(opts.match) + '% match</span>' : '';
    // Hover/tap quick actions over the cover (state painted by
    // bindBookCardActions from listMembership).
    var overlay = '';
    if (!opts.loggedIn) {
      overlay = '<div class="card-hover-actions card-hover-actions--guest">' +
        '<a class="cha-btn cha-details" href="book-details.html?id=' + book.id +
          '" title="View details" aria-label="View details for ' + esc(book.title) + '">' +
          '<i class="fas fa-eye"></i><span>View Details</span></a>' +
      '</div>';
    } else {
      // Direct status pills — no menu to open, so the status
      // action can never fail to appear. Clicking a pill sets
      // that status; clicking the current pill removes it.
      var pillLabels = { want_to_read: 'Want', currently_reading: 'Reading', read: 'Finished' };
      overlay = '<div class="card-hover-actions">' +
        '<div class="cha-top-row">' +
          '<button type="button" class="cha-btn cha-fav" data-cha="favorites" ' +
            'data-book-id="' + book.id + '" title="Favorite" aria-label="Toggle favorite" aria-pressed="false">' +
            '<i class="far fa-heart"></i></button>' +
          '<span class="cha-top-spacer"></span>' +
          (opts.allowCoverChange
            ? '<button type="button" class="cha-btn" data-change-cover data-kind="catalog" data-id="' + book.id +
              '" data-title="' + esc(book.title) + '" data-author="' + esc(book.author) +
              '" title="Change cover" aria-label="Change cover"><i class="fas fa-image"></i></button>'
            : '') +
          '<a class="cha-btn cha-details" href="book-details.html?id=' + book.id +
            '" title="View details" aria-label="View details"><i class="fas fa-eye"></i></a>' +
        '</div>' +
        '<div class="cha-status-pills" role="group" aria-label="Reading status">' +
          STATUS_LISTS.map(function (st) {
            return '<button type="button" class="cha-pill" data-cha-set="' + st +
              '" data-book-id="' + book.id + '" title="' + LIST_LABELS[st] +
              '" aria-label="Mark as ' + LIST_LABELS[st] + '" aria-pressed="false">' +
              '<i class="fas fa-check cha-check"></i>' + pillLabels[st] + '</button>';
          }).join('') +
        '</div>' +
      '</div>';
    }
    return '<div class="book-card" data-card-book-id="' + book.id + '">' +
      '<a class="book-card-link" href="book-details.html?id=' + book.id +
        '" aria-label="View details for ' + esc(book.title) + '"></a>' +
      '<div class="book-cover">' + cover + match + overlay + '</div>' +
      '<div class="book-info">' +
        '<h3 class="book-title">' + esc(book.title) + '</h3>' +
        '<p class="book-author">by ' + esc(book.author) + '</p>' + genreChip + reason +
        '<div class="book-rating"><div class="stars">' + stars(book.average_rating) + '</div>' +
          '<span class="rating-text">' + (Number(book.average_rating) || 0).toFixed(1) +
          ' (' + (book.total_reviews || 0) + ' reviews)</span></div>' +
      '</div></div>';
  }

  // Paint favorite/status state on every card in a container.
  function paintCardStates(container) {
    if (!container) return;
    listMembership().then(function (map) {
      container.querySelectorAll('[data-card-book-id]').forEach(function (card) {
        var e = map[card.getAttribute('data-card-book-id')] ||
          { favorites: false, status: null };
        var fav = card.querySelector('.cha-fav');
        if (fav) {
          fav.classList.toggle('is-active', !!e.favorites);
          var icon = '<i class="' + (e.favorites ? 'fas' : 'far') + ' fa-heart"></i>';
          if (fav.innerHTML !== icon) fav.innerHTML = icon;
        }
        if (fav) fav.setAttribute('aria-pressed', e.favorites ? 'true' : 'false');
        card.querySelectorAll('[data-cha-set]').forEach(function (item) {
          var current = item.getAttribute('data-cha-set') === e.status;
          item.classList.toggle('is-current', current);
          item.setAttribute('aria-pressed', current ? 'true' : 'false');
        });
      });
    });
  }

  // Delegated clicks for floating hover actions inside a
  // container. [data-change-cover] is handled by cover-picker.js.
  // Safe to call once per container; repaints state after each change
  // and whenever the container's cards are re-rendered (call again —
  // listener binds once, painting always runs).
  function bindBookCardActions(container, onChange) {
    if (!container) return;
    paintCardStates(container);
    if (container._fmrCardActionsBound) return;
    container._fmrCardActionsBound = true;
    // Pages often bind before cards render / re-render on paging:
    // repaint state when new cards land.
    if (window.MutationObserver) {
      var paintQueued = false;
      new MutationObserver(function () {
        if (paintQueued) return;
        paintQueued = true;
        setTimeout(function () {
          paintQueued = false;
          paintCardStates(container);
        }, 0);
      }).observe(container, { childList: true, subtree: true });
    }
    function done(ok) {
      paintCardStates(container);
      if (ok && onChange) onChange();
    }
    // Status pill clicked directly on the card.
    function handleSetStatus(setBtn) {
      var sid = Number(setBtn.getAttribute('data-book-id'));
      var type = setBtn.getAttribute('data-cha-set');
      membershipSnapshot(sid).then(function (prev) {
        // Choosing the current status again removes it.
        var removing = prev.status === type;
        // Optimistic paint so the card reacts instantly; the
        // write below confirms or reverts it.
        noteMembership(sid, type, !removing);
        paintCardStates(container);
        var action = removing
          ? removeFromList(sid, type)
          : addToList(sid, type, { silent: true });
        return action.then(function (ok) {
          if (!ok) {
            if (prev.status) noteMembership(sid, prev.status, true);
            else noteMembership(sid, type, false);
            paintCardStates(container);
          }
          if (ok) {
            toastUndo(removing
              ? 'Removed from ' + LIST_LABELS[type] + '.'
              : (prev.status ? 'Moved to ' : 'Added to ') +
                LIST_LABELS[type] + '.',
              function () {
                return restoreMembership(sid, prev).then(function () {
                  paintCardStates(container);
                  if (onChange) onChange();
                });
              });
          }
          return ok;
        });
      }).then(done);
    }
    container.addEventListener('click', function (e) {
      var pill = e.target.closest('[data-cha-set]');
      if (pill && container.contains(pill)) {
        e.preventDefault();
        e.stopPropagation();
        handleSetStatus(pill);
        return;
      }
      var chaBtn = e.target.closest('[data-cha]');
      if (!chaBtn) return;
      e.preventDefault();
      e.stopPropagation();
      if (chaBtn.getAttribute('data-cha') === 'favorites') {
        var fid = Number(chaBtn.getAttribute('data-book-id'));
        membershipSnapshot(fid).then(function (prev) {
          noteMembership(fid, 'favorites', !prev.favorites);
          paintCardStates(container);
          var action = prev.favorites
            ? removeFromList(fid, 'favorites')
            : addToList(fid, 'favorites', { silent: true });
          return action.then(function (ok) {
            if (!ok) {
              noteMembership(fid, 'favorites', !!prev.favorites);
              paintCardStates(container);
            }
            if (ok) {
              toastUndo(prev.favorites
                ? 'Removed from Favorites.' : 'Added to Favorites.',
                function () {
                  return restoreMembership(fid, prev).then(function () {
                    paintCardStates(container);
                    if (onChange) onChange();
                  });
                });
            }
            return ok;
          });
        }).then(done);
      }
    });
  }

  // ---- Global search (Ctrl+K command palette) ----------------------
  // Available on shell, My Library and public pages. Searches catalog
  // books, the user's uploads, authors and genres; grouped results,
  // keyboard navigation. Logged out: catalog/authors/genres only.
  var gsEls = null;
  var gsItems = [];      // flat [{href}] in render order
  var gsActive = -1;
  var gsTimer = null;
  var gsSeq = 0;

  function gsBuild() {
    if (gsEls) return gsEls;
    var wrap = document.createElement('div');
    wrap.className = 'gs-overlay';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div class="gs-palette" role="dialog" aria-modal="true" aria-label="Search">' +
        '<div class="gs-input-row"><i class="fas fa-magnifying-glass"></i>' +
          '<input type="search" class="gs-input" placeholder="Search books, authors, genres…" ' +
            'aria-label="Search books, authors, genres" autocomplete="off">' +
          '<kbd>Esc</kbd></div>' +
        '<div class="gs-results" role="listbox"></div>' +
        '<div class="gs-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>' +
          '<span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>' +
      '</div>';
    document.body.appendChild(wrap);
    gsEls = {
      overlay: wrap,
      input: wrap.querySelector('.gs-input'),
      results: wrap.querySelector('.gs-results'),
    };
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap) closeGlobalSearch();
    });
    gsEls.input.addEventListener('input', function () {
      clearTimeout(gsTimer);
      gsTimer = setTimeout(function () { runGlobalSearch(gsEls.input.value); }, 220);
    });
    gsEls.input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        moveGlobalSearch(e.key === 'ArrowDown' ? 1 : -1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        var item = gsItems[gsActive] || gsItems[0];
        if (item) { closeGlobalSearch(); window.location.href = item.href; }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeGlobalSearch();
      }
    });
    gsEls.results.addEventListener('click', function (e) {
      var row = e.target.closest('[data-gs-href]');
      if (!row) return;
      closeGlobalSearch();
      window.location.href = row.getAttribute('data-gs-href');
    });
    gsEls.results.addEventListener('mousemove', function (e) {
      var row = e.target.closest('[data-gs-index]');
      if (row) setGlobalSearchActive(Number(row.getAttribute('data-gs-index')));
    });
    return gsEls;
  }

  function openGlobalSearch(prefill) {
    var els = gsBuild();
    els.overlay.hidden = false;
    document.body.classList.add('gs-open');
    if (prefill) els.input.value = prefill;
    els.input.focus();
    els.input.select();
    runGlobalSearch(els.input.value);
  }
  function closeGlobalSearch() {
    if (!gsEls) return;
    gsEls.overlay.hidden = true;
    document.body.classList.remove('gs-open');
  }
  function setGlobalSearchActive(index) {
    gsActive = index;
    if (!gsEls) return;
    gsEls.results.querySelectorAll('[data-gs-index]').forEach(function (row) {
      var on = Number(row.getAttribute('data-gs-index')) === index;
      row.classList.toggle('is-active', on);
      if (on) row.scrollIntoView({ block: 'nearest' });
    });
  }
  function moveGlobalSearch(delta) {
    if (!gsItems.length) return;
    var next = gsActive + delta;
    if (next < 0) next = gsItems.length - 1;
    if (next >= gsItems.length) next = 0;
    setGlobalSearchActive(next);
  }

  function gsRow(item, index) {
    var thumb = item.cover
      ? '<img class="gs-thumb" src="' + esc(item.cover) + '" alt="" loading="lazy">'
      : '<span class="gs-thumb gs-thumb-icon"><i class="fas ' +
          (item.icon || 'fa-book') + '"></i></span>';
    return '<div class="gs-row" role="option" data-gs-index="' + index +
      '" data-gs-href="' + esc(item.href) + '">' + thumb +
      '<span class="gs-row-main"><strong>' + esc(item.title) + '</strong>' +
      (item.sub ? '<small>' + esc(item.sub) + '</small>' : '') + '</span>' +
      (item.badge ? '<span class="gs-badge">' + esc(item.badge) + '</span>' : '') +
      '</div>';
  }

  // Pure grouping helper (also exercised by tests): turns raw query
  // results into ordered groups + flat navigation list.
  function groupGlobalResults(data) {
    var groups = [];
    function add(label, items) { if (items.length) groups.push({ label: label, items: items }); }
    add('Your uploads', (data.uploads || []).map(function (r) {
      var audio = r.file_type === 'mp3' || r.file_type === 'm4b';
      return {
        title: r.title || 'Untitled', sub: r.author || '',
        cover: r._coverUrl || null, icon: audio ? 'fa-headphones' : 'fa-book-open',
        badge: audio ? 'Audiobook' : String(r.file_type || '').toUpperCase(),
        href: (audio ? 'listen.html?id=' : 'reader.html?id=') + r.id,
      };
    }));
    add('Books', (data.books || []).map(function (b) {
      return {
        title: b.title, sub: b.author || '', cover: b.cover_image_url || null,
        icon: 'fa-book', badge: b.genre && b.genre.name ? b.genre.name : '',
        href: 'book-details.html?id=' + b.id,
      };
    }));
    var seenAuthors = {};
    add('Authors', (data.authors || []).filter(function (a) {
      if (!a || seenAuthors[a]) return false;
      seenAuthors[a] = true;
      return true;
    }).slice(0, 4).map(function (a) {
      return {
        title: a, sub: 'Author', cover: null, icon: 'fa-user-pen', badge: '',
        href: 'books.html?q=' + encodeURIComponent(a),
      };
    }));
    add('Genres', (data.genres || []).map(function (g) {
      return {
        title: g.name, sub: 'Genre', cover: null, icon: 'fa-layer-group', badge: '',
        href: 'books.html?genre=' + g.id,
      };
    }));
    var flat = [];
    groups.forEach(function (g) { g.items.forEach(function (i) { flat.push(i); }); });
    return { groups: groups, flat: flat };
  }

  function runGlobalSearch(raw) {
    var els = gsBuild();
    var q = String(raw || '').trim();
    var seq = ++gsSeq;
    if (!sb) {
      els.results.innerHTML = '<p class="gs-empty">Search needs Supabase connected.</p>';
      gsItems = [];
      return;
    }
    if (q.length < 2) {
      els.results.innerHTML = '<p class="gs-empty">Type at least 2 characters to search ' +
        'books, authors and genres.</p>';
      gsItems = [];
      gsActive = -1;
      return;
    }
    els.results.innerHTML = '<p class="gs-empty">Searching…</p>';
    var term = q.replace(/[,()%\\]/g, ' ').trim();
    var like = '%' + term + '%';
    var booksP = sb.from('books')
      .select('id, title, author, cover_image_url, genre:genres(name)')
      .or('title.ilike.' + like + ',author.ilike.' + like + ',isbn.ilike.' + like)
      .limit(6);
    var authorsP = sb.from('books').select('author')
      .ilike('author', like).limit(50);
    var uploadsP = user().then(function (u) {
      if (!u) return { data: [] };
      return sb.from('user_library_books')
        .select('id, title, author, file_type, cover_path')
        .eq('user_id', u.id)
        .or('title.ilike.' + like + ',author.ilike.' + like)
        .limit(6);
    });
    Promise.all([booksP, authorsP, uploadsP, genres()]).then(function (res) {
      if (seq !== gsSeq || gsEls.overlay.hidden) return null;
      var books = (res[0] && res[0].data) || [];
      var uploads = (res[2] && res[2].data) || [];
      var matchedGenres = (res[3] || []).filter(function (g) {
        return g.name.toLowerCase().indexOf(q.toLowerCase()) !== -1;
      }).slice(0, 4);
      return applyCoverOverrides(books).then(function () {
        return Promise.all(uploads.map(function (r) {
          return uploadCoverUrl(r).then(function (url) { r._coverUrl = url; });
        }));
      }).then(function () {
        if (seq !== gsSeq || gsEls.overlay.hidden) return;
        var grouped = groupGlobalResults({
          books: books,
          uploads: uploads,
          authors: ((res[1] && res[1].data) || []).map(function (r) { return r.author; }),
          genres: matchedGenres,
        });
        gsItems = grouped.flat;
        if (!gsItems.length) {
          els.results.innerHTML = '<p class="gs-empty">No matches for “' +
            esc(q) + '”.</p>';
          gsActive = -1;
          return;
        }
        var index = 0;
        els.results.innerHTML = grouped.groups.map(function (g) {
          return '<p class="gs-group">' + esc(g.label) + '</p>' +
            g.items.map(function (item) { return gsRow(item, index++); }).join('');
        }).join('');
        setGlobalSearchActive(0);
      });
    }).catch(function (err) {
      if (seq !== gsSeq) return;
      if (window.console) console.error('Global search failed:', err);
      els.results.innerHTML = '<p class="gs-empty">Search failed — try again.</p>';
      gsItems = [];
    });
  }

  // Ctrl+K opens the palette on shell/My Library pages. Capture phase
  // so it wins over My Library's older focus-the-sidebar-search handler.
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
      // Everywhere except the reader/listen topbars. Guests search
      // the catalog/authors/genres only (uploads need a session).
      if (document.querySelector('.reader-shell')) return;
      e.preventDefault();
      e.stopPropagation();
      if (gsEls && !gsEls.overlay.hidden) closeGlobalSearch();
      else openGlobalSearch();
    } else if (e.key === 'Escape' && gsEls && !gsEls.overlay.hidden) {
      closeGlobalSearch();
    }
  }, true);

  window.FMR = {
    sb: sb,
    configured: configured,
    esc: esc,
    qs: qs,
    toast: toast,
    toastUndo: toastUndo,
    emptyState: emptyState,
    skeletonCards: skeletonCards,
    fail: fail,
    showSetupBanner: showSetupBanner,
    user: user,
    requireAuth: requireAuth,
    profile: profile,
    logout: logout,
    renderChrome: renderChrome,
    applyPublicChrome: applyPublicChrome,
    hasSessionHint: hasSessionHint,
    stars: stars,
    LIST_LABELS: LIST_LABELS,
    signedUrl: signedUrl,
    applyCoverOverrides: applyCoverOverrides,
    uploadCoverUrl: uploadCoverUrl,
    genres: genres,
    toggleTheme: toggleTheme,
    setTheme: setTheme,
    currentTheme: currentTheme,
    addToList: addToList,
    removeFromList: removeFromList,
    notifyListsChanged: notifyListsChanged,
    uploadIsFavorite: uploadIsFavorite,
    uploadStatus: uploadStatus,
    bookCard: bookCard,
    bindBookCardActions: bindBookCardActions,
    listMembership: listMembership,
    membershipSnapshot: membershipSnapshot,
    restoreMembership: restoreMembership,
    clampMenuPosition: clampMenuPosition,
    positionMenu: positionMenu,
    openMenu: openMenu,
    closeMenus: closeMenus,
    isMenuOpenFor: isMenuOpenFor,
    bindDropdownMenu: bindDropdownMenu,
    supportsPopover: supportsPopover,
    openGlobalSearch: openGlobalSearch,
    closeGlobalSearch: closeGlobalSearch,
    _groupGlobalResults: groupGlobalResults,
  };

  if (!configured) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', showSetupBanner);
    } else {
      showSetupBanner();
    }
  }
})();
