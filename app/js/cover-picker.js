// FindMyRead change-cover picker (Supabase version).
//
// Self-contained: injects its own modal DOM (same markup/classes as the
// PHP includes/cover-picker.php, styled by css/cover-picker.css) and
// opens for any click on [data-change-cover] carrying data-kind
// ("catalog" | "upload"), data-id, data-title and data-author —
// including elements rendered after this script loads (delegated).
//
// Three tabs, like the PHP picker:
//   Find online — Open Library search, click a cover to use it
//   Image URL   — paste a direct image link
//   Upload      — choose an image from the device
// The image bytes are always fetched/read in the browser, uploaded to
// the private "covers" storage bucket at <uid>/<random>.jpg, then:
//   catalog -> upsert user_book_covers (personal cover override)
//   upload  -> update user_library_books.cover_path
// The previous cover object is deleted best-effort.
//
// API: window.FMR_COVER_PICKER = { open(kind, id, title, author),
//                                  removeCover(kind, id) }
// After a save or removal it toasts and dispatches
//   window CustomEvent "fmr:cover-changed" { detail: { kind, id } }
// so pages can refresh their grids.
//
// Load order: js/config.js, supabase-js, js/common.js, then this file.
(function () {
  'use strict';

  var FMR = window.FMR || {};
  var MAX_COVER_BYTES = 5 * 1024 * 1024; // same cap as the PHP picker

  // ---- Modal DOM (mirrors includes/cover-picker.php) -------------
  var picker = document.createElement('div');
  picker.className = 'cover-picker-backdrop';
  picker.id = 'coverPicker';
  picker.hidden = true;
  picker.innerHTML =
    '<div class="cover-picker" role="dialog" aria-modal="true" aria-labelledby="coverPickerTitle">' +
      '<div class="cover-picker-head">' +
        '<h2 id="coverPickerTitle">Change cover</h2>' +
        '<button type="button" id="coverPickerClose" aria-label="Close">' +
          '<i class="fas fa-xmark"></i></button>' +
      '</div>' +
      '<p class="cover-picker-book" id="coverPickerBook"></p>' +
      '<div class="cover-picker-tabs">' +
        '<button type="button" class="cover-tab active" data-cover-tab="online">' +
          '<i class="fas fa-globe"></i> Find online</button>' +
        '<button type="button" class="cover-tab" data-cover-tab="url">' +
          '<i class="fas fa-link"></i> Image URL</button>' +
        '<button type="button" class="cover-tab" data-cover-tab="upload">' +
          '<i class="fas fa-upload"></i> Upload</button>' +
      '</div>' +
      '<div class="cover-tab-panel" data-cover-panel="online">' +
        '<div class="cover-search-row">' +
          '<input type="text" id="coverSearchInput" placeholder="Search by title or author">' +
          '<button type="button" id="coverSearchBtn" class="cover-primary-btn">' +
            '<i class="fas fa-magnifying-glass"></i> Search</button>' +
        '</div>' +
        '<p class="cover-picker-status" id="coverSearchStatus">' +
          'Covers from Open Library — click one to use it.</p>' +
        '<div class="cover-results" id="coverResults"></div>' +
      '</div>' +
      '<div class="cover-tab-panel" data-cover-panel="url" hidden>' +
        '<p class="cover-picker-status">Paste a direct link to a cover image (JPG, PNG, WebP or GIF).</p>' +
        '<div class="cover-search-row">' +
          '<input type="url" id="coverUrlInput" placeholder="https://example.com/cover.jpg">' +
          '<button type="button" id="coverUrlBtn" class="cover-primary-btn">Use this image</button>' +
        '</div>' +
      '</div>' +
      '<div class="cover-tab-panel" data-cover-panel="upload" hidden>' +
        '<p class="cover-picker-status">Choose a cover image from your device.</p>' +
        '<label class="cover-upload-drop" for="coverPickerFile">' +
          '<i class="fas fa-image"></i><span>Choose a JPG, PNG, WebP or GIF</span></label>' +
        '<input type="file" id="coverPickerFile" accept=".jpg,.jpeg,.png,.webp,.gif,image/*" hidden>' +
      '</div>' +
      '<p class="cover-picker-status" id="coverPickerStatus"></p>' +
    '</div>';

  function mount() {
    if (!document.getElementById('coverPicker')) document.body.appendChild(picker);
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);

  function el(id) { return picker.querySelector('#' + id); }
  var bookLabel = el('coverPickerBook');
  var status = el('coverPickerStatus');
  var searchInput = el('coverSearchInput');
  var searchStatus = el('coverSearchStatus');
  var results = el('coverResults');
  var urlInput = el('coverUrlInput');
  var fileInput = el('coverPickerFile');

  var current = null; // { kind, id, title, author }
  var busy = false;

  function setStatus(message) { status.textContent = message || ''; }

  function toast(message, type) {
    if (FMR.toast) FMR.toast(message, type);
  }

  function setBusy(on) {
    busy = on;
    picker.querySelectorAll('button, input').forEach(function (node) {
      node.disabled = on;
    });
  }

  // Ids from data attributes are strings; numeric ids (bigint columns)
  // go back to numbers so PostgREST matches the column type, while
  // uuid ids pass through untouched.
  function dbId(id) {
    return (typeof id === 'string' && /^\d+$/.test(id)) ? Number(id) : id;
  }

  function randomName() {
    if (window.crypto && crypto.randomUUID) {
      return crypto.randomUUID().replace(/-/g, '');
    }
    if (window.crypto && crypto.getRandomValues) {
      var bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.prototype.map.call(bytes, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    }
    return Date.now().toString(16) + Math.random().toString(16).slice(2);
  }

  // Resolves the signed-in user, or toasts + redirects to login.
  function requireUser() {
    if (!FMR.configured || !FMR.sb) {
      toast('Supabase is not connected yet — see the setup note at the top of the page.', 'error');
      return Promise.resolve(null);
    }
    return FMR.user().then(function (u) {
      if (!u) {
        toast('Log in to change covers.', 'error');
        window.location.href = 'login.html?next=' +
          encodeURIComponent(window.location.pathname.split('/').pop() + window.location.search);
        return null;
      }
      return u;
    });
  }

  function announce(kind, id) {
    // Dispatched on document with bubbles so listeners registered on
    // either document or window both hear it exactly once.
    document.dispatchEvent(new CustomEvent('fmr:cover-changed', {
      bubbles: true,
      detail: { kind: kind, id: id },
    }));
  }

  function deleteObject(path) {
    if (!path || !FMR.sb) return Promise.resolve();
    return FMR.sb.storage.from('covers').remove([path])
      .then(function () {}, function () {});
  }

  // Current cover_path for this book, so the old object can be removed
  // after the new one is saved. Best-effort: null on any failure.
  function existingCoverPath(user, kind, id) {
    var query = kind === 'catalog'
      ? FMR.sb.from('user_book_covers').select('cover_path')
          .eq('user_id', user.id).eq('book_id', dbId(id)).maybeSingle()
      : FMR.sb.from('user_library_books').select('cover_path')
          .eq('user_id', user.id).eq('id', dbId(id)).maybeSingle();
    return query.then(function (res) {
      return (res.data && res.data.cover_path) || null;
    }).catch(function () { return null; });
  }

  // Upload the image blob and point the book at it.
  function saveCoverBlob(blob) {
    if (!current || busy) return Promise.resolve(false);
    if (!blob || !blob.type || blob.type.indexOf('image/') !== 0) {
      setStatus('That does not look like an image (JPG, PNG, WebP or GIF).');
      return Promise.resolve(false);
    }
    if (blob.size > MAX_COVER_BYTES) {
      setStatus('That image is larger than 5 MB. Pick a smaller one.');
      return Promise.resolve(false);
    }
    var target = current;
    setBusy(true);
    setStatus('Saving cover...');
    return requireUser().then(function (user) {
      if (!user) { setBusy(false); return false; }
      var path = user.id + '/' + randomName() + '.jpg';
      return existingCoverPath(user, target.kind, target.id).then(function (oldPath) {
        return FMR.sb.storage.from('covers')
          .upload(path, blob, { contentType: blob.type, upsert: false })
          .then(function (up) {
            if (up.error) throw up.error;
            var save = target.kind === 'catalog'
              ? FMR.sb.from('user_book_covers').upsert(
                  { user_id: user.id, book_id: dbId(target.id), cover_path: path },
                  { onConflict: 'user_id,book_id' })
              : FMR.sb.from('user_library_books')
                  .update({ cover_path: path })
                  .eq('user_id', user.id).eq('id', dbId(target.id));
            return save.then(function (res) {
              if (res.error) {
                // Don't leave an orphaned object behind.
                return deleteObject(path).then(function () { throw res.error; });
              }
              return oldPath && oldPath !== path ? deleteObject(oldPath) : null;
            });
          })
          .then(function () {
            setBusy(false);
            setStatus('');
            close();
            toast('Cover updated.', 'success');
            announce(target.kind, target.id);
            return true;
          });
      });
    }).catch(function (error) {
      setBusy(false);
      if (FMR.fail) FMR.fail(error, 'Could not save that cover.');
      setStatus('Could not save that cover. Please try again.');
      return false;
    });
  }

  // Download the image in the browser, then save it as an upload.
  // `fromUrlTab` distinguishes a pasted URL (where a CORS failure needs
  // the download-and-upload hint) from an Open Library cover.
  function saveCoverFromUrl(url, fromUrlTab) {
    if (busy) return;
    setStatus('Downloading cover...');
    fetch(url)
      .then(function (response) {
        if (!response.ok) throw new Error('download failed (' + response.status + ')');
        return response.blob();
      })
      .then(function (blob) {
        if (!blob.type || blob.type.indexOf('image/') !== 0) {
          throw new Error('not an image');
        }
        return saveCoverBlob(blob);
      })
      .catch(function () {
        if (fromUrlTab) {
          var message = 'Could not download that image from here — the site ' +
            'probably blocks other sites from fetching it. Download the image ' +
            'yourself, then use the Upload tab to add it.';
          setStatus(message);
          toast(message, 'error');
        } else {
          setStatus('Could not download that cover. Try another one, paste ' +
            'an image URL, or upload one instead.');
        }
      });
  }

  // ---- Online search (Open Library) -------------------------------
  function searchOnline() {
    var query = searchInput.value.trim();
    if (!query) {
      searchStatus.textContent = 'Type a title or author, then search.';
      return;
    }
    searchStatus.textContent = 'Searching online covers...';
    results.innerHTML = '';
    var url = 'https://openlibrary.org/search.json?limit=24' +
      '&fields=title,author_name,cover_i&q=' + encodeURIComponent(query);
    fetch(url)
      .then(function (response) {
        if (!response.ok) throw new Error('search failed');
        return response.json();
      })
      .then(function (data) {
        var docs = (data.docs || []).filter(function (doc) { return doc.cover_i; });
        if (!docs.length) {
          searchStatus.textContent = 'No covers found for that search. ' +
            'Try the title alone, paste an image URL, or upload one.';
          return;
        }
        searchStatus.textContent = 'Click a cover to use it.';
        docs.forEach(function (doc) {
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'cover-result';
          button.title = (doc.title || '') +
            (doc.author_name && doc.author_name[0] ? ' — ' + doc.author_name[0] : '');
          var img = document.createElement('img');
          img.src = 'https://covers.openlibrary.org/b/id/' + doc.cover_i + '-M.jpg';
          img.alt = doc.title || 'Book cover';
          img.loading = 'lazy';
          button.appendChild(img);
          button.addEventListener('click', function () {
            saveCoverFromUrl(
              'https://covers.openlibrary.org/b/id/' + doc.cover_i + '-L.jpg', false);
          });
          results.appendChild(button);
        });
      })
      .catch(function () {
        searchStatus.textContent = 'Online search failed. Check your ' +
          'connection, or paste an image URL / upload instead.';
      });
  }

  // ---- Open / close ------------------------------------------------
  function open(kind, id, title, author) {
    return requireUser().then(function (user) {
      if (!user) return false;
      current = {
        kind: kind === 'catalog' ? 'catalog' : 'upload',
        id: id,
        title: title || '',
        author: author || '',
      };
      bookLabel.textContent = current.title +
        (current.author ? ' — ' + current.author : '');
      searchInput.value = (current.title + ' ' + current.author).trim();
      urlInput.value = '';
      setStatus('');
      setBusy(false);
      // Reset to the online tab, like a fresh PHP picker.
      picker.querySelectorAll('.cover-tab').forEach(function (tab) {
        tab.classList.toggle('active', tab.getAttribute('data-cover-tab') === 'online');
      });
      picker.querySelectorAll('.cover-tab-panel').forEach(function (panel) {
        panel.hidden = panel.getAttribute('data-cover-panel') !== 'online';
      });
      picker.hidden = false;
      searchOnline();
      return true;
    });
  }

  function close() {
    picker.hidden = true;
    current = null;
  }

  // Remove the personal/uploaded cover entirely (catalog books fall
  // back to their catalog cover). Deletes the row/cover_path and the
  // storage object, then toasts + announces like a save.
  function removeCover(kind, id) {
    kind = kind === 'catalog' ? 'catalog' : 'upload';
    return requireUser().then(function (user) {
      if (!user) return false;
      return existingCoverPath(user, kind, id).then(function (oldPath) {
        var clear = kind === 'catalog'
          ? FMR.sb.from('user_book_covers').delete()
              .eq('user_id', user.id).eq('book_id', dbId(id))
          : FMR.sb.from('user_library_books')
              .update({ cover_path: null })
              .eq('user_id', user.id).eq('id', dbId(id));
        return clear.then(function (res) {
          if (res.error) throw res.error;
          return deleteObject(oldPath);
        });
      }).then(function () {
        toast(kind === 'catalog' ? 'Your cover was removed.' : 'Cover removed.', 'success');
        announce(kind, id);
        return true;
      });
    }).catch(function (error) {
      if (FMR.fail) FMR.fail(error, 'Could not remove that cover.');
      return false;
    });
  }

  // ---- Wiring -------------------------------------------------------
  // Delegated: cards are rendered dynamically on most pages.
  document.addEventListener('click', function (event) {
    var button = event.target.closest && event.target.closest('[data-change-cover]');
    if (!button) return;
    event.preventDefault();
    open(
      button.getAttribute('data-kind'),
      button.getAttribute('data-id'),
      button.getAttribute('data-title') || '',
      button.getAttribute('data-author') || ''
    );
  });

  el('coverPickerClose').addEventListener('click', close);
  picker.addEventListener('click', function (event) {
    if (event.target === picker && !busy) close();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !picker.hidden && !busy) close();
  });

  picker.querySelectorAll('.cover-tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      picker.querySelectorAll('.cover-tab').forEach(function (t) {
        t.classList.toggle('active', t === tab);
      });
      picker.querySelectorAll('.cover-tab-panel').forEach(function (panel) {
        panel.hidden = panel.getAttribute('data-cover-panel') !==
          tab.getAttribute('data-cover-tab');
      });
    });
  });

  el('coverSearchBtn').addEventListener('click', searchOnline);
  searchInput.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      searchOnline();
    }
  });

  el('coverUrlBtn').addEventListener('click', function () {
    var url = urlInput.value.trim();
    if (!url) {
      setStatus('Paste an image URL first.');
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      setStatus('That is not a valid image URL — it should start with https://');
      return;
    }
    saveCoverFromUrl(url, true);
  });
  urlInput.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      el('coverUrlBtn').click();
    }
  });

  fileInput.addEventListener('change', function () {
    if (fileInput.files.length) saveCoverBlob(fileInput.files[0]);
    fileInput.value = '';
  });

  window.FMR_COVER_PICKER = { open: open, removeCover: removeCover };
})();
