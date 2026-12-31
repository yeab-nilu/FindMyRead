// My Reading Lists page (Supabase version of reading-lists.php).
//
// A distinct page from My Library: one tab per list (Want to Read,
// Currently Reading, Finished, Favorites), selected with ?list=
// (default want_to_read, like the PHP page). Catalog books come from
// user_reading_lists joined to books; the user's own uploads
// (user_library_books) join the tab matching their reading_status,
// so counts cover both. Favorites is independent: a book may be in
// Favorites AND exactly one reading status, so a favorited book has
// an entry in both tabs. Moving between statuses keeps Favorites;
// adding to Favorites keeps the status. Uploads mirror this with
// is_favorite + reading_status (legacy 'favorites' status reads as
// favorite + want_to_read). Uploads are never deleted from here.
(function () {
  'use strict';

  var esc = FMR.esc;

  // One logical reading order everywhere (stats row and tabs):
  // Want to Read -> Currently Reading -> Finished -> Favorites.
  var LISTS = [
    { type: 'want_to_read', label: 'Want to Read', icon: 'fa-clock' },
    { type: 'currently_reading', label: 'Currently Reading', icon: 'fa-book-open' },
    { type: 'read', label: 'Finished', icon: 'fa-circle-check' },
    { type: 'favorites', label: 'Favorites', icon: 'fa-heart' },
  ];
  var STATS = [
    { type: 'want_to_read', label: 'Want to Read' },
    { type: 'currently_reading', label: 'Currently Reading' },
    { type: 'read', label: 'Finished' },
    { type: 'favorites', label: 'Favorites' },
  ];
  var LABELS = {};
  var ICONS = {};
  LISTS.forEach(function (list) {
    LABELS[list.type] = list.label;
    ICONS[list.type] = list.icon;
  });

  function validList(type) {
    return Object.prototype.hasOwnProperty.call(LABELS, type) ? type : null;
  }

  var currentUser = null;
  var items = []; // unified catalog + upload entries, see load()
  var activeList = validList(FMR.qs('list')) || 'want_to_read';
  var loaded = false;

  var statsArea = document.getElementById('listStats');
  var tabsArea = document.getElementById('listTabs');
  var heading = document.getElementById('listHeading');
  var content = document.getElementById('listContent');

  FMRLibraryShell.render('my-lists');

  function counts() {
    var byType = { favorites: 0, currently_reading: 0, want_to_read: 0, read: 0 };
    items.forEach(function (item) {
      if (byType[item.list_type] != null) byType[item.list_type]++;
    });
    return byType;
  }

  function safeColor(color) {
    return /^#[0-9a-f]{3,8}$/i.test(color || '') ? color : '#f97316';
  }

  function formatDate(value) {
    if (!value) return '';
    var date = new Date(value);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleDateString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric',
    });
  }

  function isAudio(item) {
    return item.file_type === 'mp3' || item.file_type === 'm4b';
  }

  // ---- Rendering ----------------------------------------------------

  function renderStats(byType) {
    statsArea.innerHTML = STATS.map(function (stat) {
      return '<a href="reading-lists.html?list=' + stat.type + '" data-list-tab="' + stat.type + '"' +
        ' class="stat-card stat-card-link' + (stat.type === activeList ? ' list-stat-active' : '') + '">' +
        '<div class="stat-number">' + (loaded ? byType[stat.type] : '–') + '</div>' +
        '<div class="stat-label">' + stat.label + '</div></a>';
    }).join('');
  }

  function renderTabs(byType) {
    tabsArea.innerHTML = LISTS.map(function (list) {
      var active = list.type === activeList;
      return '<button type="button" role="tab" aria-selected="' + active + '"' +
        ' data-list-tab="' + list.type + '"' +
        ' class="btn ' + (active ? 'btn-primary' : 'btn-outline') + '">' +
        '<i class="fas ' + list.icon + '"></i> ' + list.label +
        '<span class="list-tab-count">' + (loaded ? byType[list.type] : '–') + '</span>' +
        '</button>';
    }).join('');
  }

  // Row actions: one big primary button, a status dropdown button
  // (native Popover API via FMR.bindDropdownMenu, top layer so it
  // is never clipped) and a direct heart toggle. The dropdown
  // contains ONLY the three reading-status choices.
  var STATUS_OPTIONS = [
    { type: 'want_to_read', label: 'Want to Read', icon: 'fa-clock' },
    { type: 'currently_reading', label: 'Currently Reading', icon: 'fa-book-open' },
    { type: 'read', label: 'Finished', icon: 'fa-circle-check' },
  ];

  function menuId(item) {
    return 'list-menu-' + item.list_type + '-' + item.kind + '-' +
      String(item.id).replace(/[^a-zA-Z0-9_-]/g, '-');
  }

  function statusButton(item) {
    var current = STATUS_OPTIONS.filter(function (o) {
      return o.type === item.status_type;
    })[0];
    return '<button type="button" class="list-btn" data-list-menu-btn' +
      ' data-kind="' + item.kind + '" data-id="' + esc(item.id) + '"' +
      ' popovertarget="' + menuId(item) + '"' +
      ' aria-haspopup="menu" aria-expanded="false" title="Change reading status">' +
      '<i class="fas ' + (current ? current.icon : 'fa-plus') + '"></i>' +
      esc(current ? current.label : 'Set status') +
      '<i class="fas fa-chevron-down"></i></button>';
  }


  function menuBody(item) {
    var statusItems = STATUS_OPTIONS.map(function (opt) {
      var isCurrent = item.status_type === opt.type;
      return '<button type="button" role="menuitem" class="fmr-menu-item' +
        (isCurrent ? ' is-current' : '') + '" data-move-to="' + opt.type + '"' +
        ' data-kind="' + item.kind + '" data-id="' + esc(item.id) + '"' +
        ' aria-pressed="' + isCurrent + '">' +
        '<i class="fas ' + opt.icon + '"></i> ' + opt.label +
        '<i class="fas fa-check fmr-menu-check"></i></button>';
    }).join('');
    return '<div class="fmr-dropdown" id="' + menuId(item) + '" popover="auto"' +
      ' role="menu" aria-label="Reading status for ' + esc(item.title) + '">' +
      '<div class="fmr-menu-label">Reading status</div>' + statusItems + '</div>';
  }

  function row(item) {
    var audio = item.kind === 'upload' && isAudio(item);
    var href = item.kind === 'catalog'
      ? 'book-details.html?id=' + encodeURIComponent(item.id)
      : (audio ? 'listen.html?id=' : 'reader.html?id=') + encodeURIComponent(item.id);
    var cover = item.cover_url
      ? '<img src="' + esc(item.cover_url) + '" alt="' + esc(item.title) + '" loading="lazy">'
      : '<i class="fas ' + (audio ? 'fa-headphones' : 'fa-book') + '"></i>';
    var statusOpt = STATUS_OPTIONS.filter(function (o) {
      return o.type === item.status_type;
    })[0];
    var badge = statusOpt
      ? '<span class="list-status-badge"><i class="fas ' + statusOpt.icon + '"></i>' +
        statusOpt.label + '</span>'
      : '';
    var genreChip = item.genre_name
      ? '<span class="genre-chip" style="background:' + safeColor(item.genre_color) + '">' +
          esc(item.genre_name) + '</span>'
      : '';
    var meta = '';
    if (item.kind === 'catalog') {
      meta = '<span class="rating-text"><span class="stars">' +
        FMR.stars(item.average_rating) + '</span> ' +
        (Number(item.average_rating) || 0).toFixed(1) + '</span>';
    } else {
      meta = '<span class="upload-badge"><i class="fas ' +
        (audio ? 'fa-headphones' : 'fa-file-lines') + '"></i> ' +
        esc(String(item.file_type || '').toUpperCase()) + ' · Your upload</span>';
    }
    var added = formatDate(item.added_at);
    var progress = item.kind === 'upload' && item.progress_percent > 0 &&
        item.status_type !== 'read'
      ? '<div class="list-row-progress" title="' + item.progress_percent +
        '% ' + (audio ? 'listened' : 'read') + '"><span style="width:' +
        item.progress_percent + '%"></span></div>' +
        '<div class="list-row-added">' + item.progress_percent + '% ' +
        (audio ? 'listened' : 'read') + '</div>'
      : '';
    var fav = !!item.is_favorite;
    var primary = '<a href="' + href + '" class="list-btn list-btn-primary">' +
      '<i class="fas ' + (item.kind === 'catalog' ? 'fa-eye' : (audio ? 'fa-play' : 'fa-book-open')) +
      '"></i>' + (item.kind === 'catalog' ? 'View Details' : (audio ? 'Listen' : 'Read')) + '</a>';

    return '<article class="list-row">' +
      '<a class="list-row-cover" href="' + href + '" aria-label="' + esc(item.title) + '">' +
        cover + '</a>' +
      '<div class="list-row-main">' +
        '<h3 class="list-row-title"><a href="' + href + '">' + esc(item.title) + '</a></h3>' +
        '<p class="list-row-author">by ' + esc(item.author || 'Unknown author') + '</p>' +
        '<div class="list-row-meta">' + badge + genreChip + meta +
          (added ? '<span class="list-row-added">Added ' + esc(added) + '</span>' : '') +
        '</div>' + progress +
      '</div>' +
      '<div class="list-row-actions">' + primary + statusButton(item) +
        '<button type="button" class="list-icon-btn' + (fav ? ' is-favorite' : '') + '"' +
        ' data-favorite-toggle data-kind="' + item.kind + '" data-id="' + esc(item.id) + '"' +
        ' aria-pressed="' + fav + '" aria-label="' +
        (fav ? 'Remove from Favorites' : 'Add to Favorites') + '" title="' +
        (fav ? 'Remove from Favorites' : 'Add to Favorites') + '">' +
        '<i class="' + (fav ? 'fas' : 'far') + ' fa-heart"></i></button>' +
        menuBody(item) +
      '</div></article>';
  }

  function renderList() {
    var inList = items.filter(function (item) { return item.list_type === activeList; })
      .sort(function (a, b) {
        return String(b.added_at || '').localeCompare(String(a.added_at || ''));
      });
    heading.textContent = LABELS[activeList] + ' (' + inList.length +
      (inList.length === 1 ? ' book)' : ' books)');
    if (!loaded) {
      content.innerHTML = FMR.skeletonCards(6);
      return;
    }
    if (!inList.length) {
      var hints = {
        want_to_read: 'Books you plan to read next belong here. Browse the catalog and add one.',
        currently_reading: 'Books you are in the middle of belong here. Pick one to start.',
        read: 'Books you have finished belong here — they also power your recommendations.',
        favorites: 'Your all-time favorites belong here. Tap the heart on any book to add it.',
      };
      content.innerHTML = FMR.emptyState({
        icon: ICONS[activeList],
        title: 'No books in ' + LABELS[activeList] + ' yet',
        text: hints[activeList] +
          ' Uploads appear here too, in the list matching their status.',
        actionLabel: 'Browse books', actionHref: 'books.html',
        actionIcon: 'fa-magnifying-glass',
      });
      return;
    }
    content.innerHTML = '<div class="list-rows">' + inList.map(row).join('') + '</div>';
    // Wire status buttons to their popover dropdowns
    // (fallback: body-portal menu without Popover API).
    content.querySelectorAll('[data-list-menu-btn]').forEach(function (btn) {
      var menu = document.getElementById(btn.getAttribute('popovertarget'));
      FMR.bindDropdownMenu(btn, menu, { onClick: handleMenuClick });
    });
  }

  function renderAll() {
    FMR.closeMenus();
    var byType = counts();
    renderStats(byType);
    renderTabs(byType);
    renderList();
  }

  function selectList(type, updateUrl) {
    var valid = validList(type);
    if (!valid) return;
    activeList = valid;
    if (updateUrl) {
      try {
        history.replaceState(null, '', 'reading-lists.html?list=' + valid);
      } catch (e) { /* file:// etc. — tab still switches */ }
    }
    renderAll();
  }

  // ---- Loading --------------------------------------------------------

  function load() {
    var listsP = FMR.sb.from('user_reading_lists')
      .select('book_id, list_type, added_at, book:books(*, genre:genres(name,color))')
      .eq('user_id', currentUser.id)
      .order('added_at', { ascending: false });
    var uploadsP = FMR.sb.from('user_library_books')
      .select('*, genre:genres(name,color)')
      .eq('user_id', currentUser.id)
      .order('added_at', { ascending: false });

    return Promise.all([listsP, uploadsP]).then(function (results) {
      var listsRes = results[0], uploadsRes = results[1];
      if (listsRes.error) FMR.fail(listsRes.error, 'Could not load your reading lists.');
      if (uploadsRes.error) FMR.fail(uploadsRes.error, 'Could not load your uploaded books.');

      var catalogRows = (listsRes.data || []).filter(function (row) {
        return row.book && validList(row.list_type);
      });
      var uploadRows = uploadsRes.data || [];

      return FMR.applyCoverOverrides(catalogRows.map(function (row) { return row.book; }))
        .then(function () {
          return Promise.all(uploadRows.map(function (row) {
            return FMR.uploadCoverUrl(row).then(function (url) { row._coverUrl = url; });
          }));
        })
        .then(function () {
          // Catalog: favorites row + most recent status row per book
          // (legacy duplicate statuses ignored).
          var byBook = {};
          catalogRows.forEach(function (row) {
            var entry = byBook[row.book.id];
            if (!entry) {
              entry = byBook[row.book.id] = {
                kind: 'catalog', id: row.book.id, status_type: null,
                status_added_at: '', is_favorite: false, favorite_added_at: '',
                title: row.book.title || '', author: row.book.author || '',
                cover_url: row.book.cover_image_url || null,
                genre_name: (row.book.genre && row.book.genre.name) || '',
                genre_color: (row.book.genre && row.book.genre.color) || '',
                average_rating: Number(row.book.average_rating) || 0,
                total_reviews: row.book.total_reviews || 0,
              };
            }
            if (row.list_type === 'favorites') {
              entry.is_favorite = true;
              entry.favorite_added_at = row.added_at || '';
            } else if (!entry.status_type ||
                (row.added_at || '') >= entry.status_added_at) {
              entry.status_type = row.list_type;
              entry.status_added_at = row.added_at || '';
            }
          });
          items = [];
          Object.keys(byBook).forEach(function (id) {
            var e = byBook[id];
            if (e.status_type) {
              items.push(Object.assign({}, e, {
                list_type: e.status_type, added_at: e.status_added_at,
              }));
            }
            if (e.is_favorite) {
              items.push(Object.assign({}, e, {
                list_type: 'favorites', added_at: e.favorite_added_at,
              }));
            }
          });
          uploadRows.forEach(function (row) {
            var base = {
              kind: 'upload', id: row.id,
              status_type: FMR.uploadStatus(row),
              is_favorite: FMR.uploadIsFavorite(row),
              _legacyFavorite: row.reading_status === 'favorites',
              title: row.title || '', author: row.author || '',
              cover_url: row._coverUrl || null,
              genre_name: (row.genre && row.genre.name) || '',
              genre_color: (row.genre && row.genre.color) || '',
              file_type: row.file_type || '',
              finished_at: row.finished_at || null,
              progress_percent: Math.max(0, Math.min(100, Number(row.progress_percent) || 0)),
            };
            items.push(Object.assign({}, base, {
              list_type: base.status_type, added_at: row.added_at || '',
            }));
            if (base.is_favorite) {
              items.push(Object.assign({}, base, {
                list_type: 'favorites', added_at: row.added_at || '',
              }));
            }
          });
          loaded = true;
          renderAll();
        });
    }).catch(function (error) {
      loaded = true;
      FMR.fail(error, 'Could not load your reading lists.');
      renderAll();
    });
  }

  // ---- Actions --------------------------------------------------------

  function findItem(kind, id) {
    return items.filter(function (item) {
      return item.kind === kind && String(item.id) === String(id) &&
        item.list_type === activeList;
    })[0] || null;
  }

  function setCardBusy(control, busy) {
    var cardEl = control.closest && control.closest('.list-row, .book-card');
    if (!cardEl) return;
    cardEl.querySelectorAll('button, select').forEach(function (el) {
      el.disabled = busy;
    });
  }

  function movedToast(item, target, undoFn) {
    if (FMR.notifyListsChanged) FMR.notifyListsChanged();
    var message = target === 'read'
      ? '"' + item.title + '" marked as read.'
      : 'Moved "' + item.title + '" to ' + LABELS[target] + '.';
    if (undoFn) FMR.toastUndo(message, undoFn);
    else FMR.toast(message, 'success');
  }
  // Snapshot/restore for Undo (favorites + one status, exact).
  function snapshotOf(item) {
    return {
      status_type: item.status_type, is_favorite: item.is_favorite,
      finished_at: item.finished_at || null,
      progress_percent: item.progress_percent,
      _legacyFavorite: item._legacyFavorite,
    };
  }
  function undoCatalog(item, prev) {
    return FMR.restoreMembership(item.id, {
      favorites: !!prev.is_favorite, status: prev.status_type || null,
    }).then(function () { return load(); });
  }
  function undoUpload(item, prev) {
    var patch = {
      reading_status: prev._legacyFavorite ? 'favorites' : prev.status_type,
      finished_at: prev.finished_at,
      progress_percent: prev.progress_percent,
    };
    if (!prev._legacyFavorite) patch.is_favorite = prev.is_favorite;
    return updateUpload(item, patch).catch(function (error) {
      if (!('is_favorite' in patch)) throw error;
      delete patch.is_favorite;
      return updateUpload(item, patch);
    }).then(function () { return load(); });
  }

  function siblings(item) {
    return items.filter(function (other) {
      return other.kind === item.kind && String(other.id) === String(item.id);
    });
  }
  function syncSiblings(item, patch) {
    siblings(item).forEach(function (other) { Object.assign(other, patch); });
  }

  // Catalog: FMR.addToList enforces Favorites + one status. Locally,
  // adding Favorites creates a Favorites entry; moving status
  // retargets the status entry; the other entry is untouched.
  function moveCatalog(item, target, control) {
    var prev = snapshotOf(item);
    setCardBusy(control, true);
    FMR.addToList(item.id, target, { silent: true }).then(function (ok) {
      if (!ok) throw new Error('move failed');
      var now = new Date().toISOString();
      if (target === 'favorites') {
        syncSiblings(item, { is_favorite: true, favorite_added_at: now });
        if (!siblings(item).some(function (o) { return o.list_type === 'favorites'; })) {
          items.push(Object.assign({}, item, { list_type: 'favorites', added_at: now }));
        }
        FMR.toastUndo('Added "' + item.title + '" to Favorites.',
          function () { return undoCatalog(item, prev); });
      } else {
        syncSiblings(item, { status_type: target, status_added_at: now });
        var statusEntry = siblings(item).filter(function (o) {
          return o.list_type !== 'favorites';
        })[0];
        if (statusEntry) {
          statusEntry.list_type = target;
          statusEntry.added_at = now;
        } else {
          items.push(Object.assign({}, item, { list_type: target, added_at: now }));
        }
        movedToast(item, target, function () { return undoCatalog(item, prev); });
      }
      renderAll();
    }).catch(function (error) {
      FMR.fail(error, 'Could not move that book.');
      setCardBusy(control, false);
      load();
    });
  }

  function updateUpload(item, patch) {
    return FMR.sb.from('user_library_books').update(patch)
      .eq('user_id', currentUser.id).eq('id', item.id)
      .then(function (res) {
        if (res.error) throw res.error;
        return true;
      });
  }

  // Upload status move: same finished_at/progress patch as My
  // Library; a legacy favorite is preserved into is_favorite.
  function moveUpload(item, target, control) {
    var prev = snapshotOf(item);
    setCardBusy(control, true);
    if (target === 'favorites') {
      var favPatch = { is_favorite: true };
      if (item._legacyFavorite) favPatch.reading_status = item.status_type;
      updateUpload(item, favPatch).then(function () {
        var now = new Date().toISOString();
        syncSiblings(item, { is_favorite: true, _legacyFavorite: false });
        if (!siblings(item).some(function (o) { return o.list_type === 'favorites'; })) {
          items.push(Object.assign({}, item, { list_type: 'favorites', added_at: now }));
        }
        renderAll();
        FMR.toastUndo('Added "' + item.title + '" to Favorites.',
          function () { return undoUpload(item, prev); });
      }).catch(function (error) {
        FMR.fail(error, 'Could not add to Favorites — run the is_favorite ' +
          'migration SQL in Supabase first.');
        setCardBusy(control, false);
        });
      return;
    }
    var patch = { reading_status: target };
    if (item.is_favorite) patch.is_favorite = true;
    if (target === 'read') {
      patch.finished_at = item.finished_at || new Date().toISOString();
      patch.progress_percent = 100;
    } else {
      patch.finished_at = null;
    }
    updateUpload(item, patch).catch(function (error) {
      if (!patch.is_favorite) throw error;
      var retry = Object.assign({}, patch);
      delete retry.is_favorite;
      return updateUpload(item, retry).then(function () {
        FMR.toast('Status saved, but keeping Favorites needs the ' +
          'is_favorite migration SQL run in Supabase.', 'error');
      });
    }).then(function () {
      var now = new Date().toISOString();
      syncSiblings(item, {
        status_type: target, _legacyFavorite: false,
        finished_at: patch.finished_at,
      });
      if (patch.progress_percent != null) {
        syncSiblings(item, { progress_percent: patch.progress_percent });
      }
      var statusEntry = siblings(item).filter(function (o) {
        return o.list_type !== 'favorites';
      })[0];
      if (statusEntry) {
        statusEntry.list_type = target;
        statusEntry.added_at = now;
      }
      renderAll();
      movedToast(item, target, function () { return undoUpload(item, prev); });
    }).catch(function (error) {
      FMR.fail(error, 'Could not move that book.');
      setCardBusy(control, false);
    });
  }

  function moveItem(item, target, control) {
    if (!item || !validList(target)) return;
    if (target === 'favorites' && item.is_favorite) return;
    if (target !== 'favorites' && target === item.status_type) return;
    if (item.kind === 'catalog') moveCatalog(item, target, control);
    else moveUpload(item, target, control);
  }

  // Favorite heart toggle (independent of status), with Undo.
  function toggleFavorite(item, control) {
    if (!item) return;
    if (!item.is_favorite) { moveItem(item, 'favorites', control); return; }
    var prev = snapshotOf(item);
    setCardBusy(control, true);
    var done = function () {
      syncSiblings(item, { is_favorite: false, _legacyFavorite: false });
      items = items.filter(function (other) {
        return !(other.kind === item.kind &&
          String(other.id) === String(item.id) &&
          other.list_type === 'favorites');
      });
      renderAll();
      FMR.toastUndo('Removed "' + item.title + '" from Favorites.', function () {
        return item.kind === 'catalog'
          ? undoCatalog(item, prev) : undoUpload(item, prev);
      });
    };
    if (item.kind === 'catalog') {
      FMR.removeFromList(item.id, 'favorites').then(function (ok) {
        if (!ok) {
          FMR.toast('Could not remove from Favorites.', 'error');
          setCardBusy(control, false);
          return;
        }
        done();
      });
      return;
    }
    var patch = { is_favorite: false };
    if (item._legacyFavorite) patch.reading_status = item.status_type;
    updateUpload(item, patch).catch(function (error) {
      if (!item._legacyFavorite) throw error;
      return updateUpload(item, { reading_status: item.status_type || 'want_to_read' });
    }).then(done).catch(function (error) {
      FMR.fail(error, 'Could not remove from Favorites.');
      setCardBusy(control, false);
    });
  }

  // ---- Wiring ---------------------------------------------------------

  // Menu items: FMR.bindDropdownMenu delegates clicks here, then
  // closes unless this returns false.
  function handleMenuClick(e) {
    var moveTo = e.target.closest('[data-move-to]');
    if (moveTo) {
      moveItem(findItem(moveTo.getAttribute('data-kind'), moveTo.getAttribute('data-id')),
        moveTo.getAttribute('data-move-to'), moveTo);
      return;
    }
    return false; // clicked menu padding: keep open
  }

  document.addEventListener('click', function (e) {
    // Clicks inside a dropdown menu are handled by handleMenuClick;
    // status buttons open menus natively via popovertarget, so
    // nothing to do for them here.
    if (e.target.closest && e.target.closest('.fmr-dropdown')) return;
    var tab = e.target.closest && e.target.closest('[data-list-tab]');
    if (tab) {
      e.preventDefault();
      selectList(tab.getAttribute('data-list-tab'), true);
      return;
    }
    var favToggle = e.target.closest && e.target.closest('[data-favorite-toggle]');
    if (favToggle) {
      toggleFavorite(findItem(favToggle.getAttribute('data-kind'),
        favToggle.getAttribute('data-id')), favToggle);
    }
  });

  window.addEventListener('popstate', function () {
    selectList(validList(FMR.qs('list')) || 'want_to_read', false);
  });

  // A cover change (cover-picker.js) re-renders with fresh covers.
  document.addEventListener('fmr:cover-changed', function () {
    if (currentUser) load();
  });

  renderAll(); // tabs/stats shell + loading state before auth resolves
  FMR.requireAuth().then(function (u) {
    if (!u) return; // requireAuth is redirecting to login.html
    currentUser = u;
    load();
  });
})();
