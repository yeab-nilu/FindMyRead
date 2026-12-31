// Reading analytics. Finished totals count catalog books marked read
// plus uploaded books marked finished. The reading calendar shows
// finished-book covers on the day each book was finished (catalog
// 'read' added_at, uploads finished_at), with a dot on days an upload
// was last opened (last_read_at).
(function () {
  'use strict';
  var esc = FMR.esc;
  var currentUser = null;
  var area = document.getElementById('analyticsArea');
  // Calendar state survives load() re-runs (e.g. after saving goals).
  var finishedEntries = [];
  var finishedByDay = {};
  var activityByDay = {};
  var calCursor = new Date();
  calCursor.setDate(1);
  var selectedDayKey = dayKey(new Date());

  FMRLibraryShell.render('analytics');

  function fmtDate(value) {
    if (!value) return '';
    var d = new Date(value);
    return isNaN(d) ? '' : d.toLocaleDateString(undefined,
      { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  // Local-calendar day key, so a finish timestamp lands on the day
  // the user experienced it, not its UTC date.
  function dayKey(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function parseDayKey(key) {
    var parts = String(key).split('-');
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }
  function validDate(value) {
    if (!value) return null;
    var d = new Date(value);
    return isNaN(d) ? null : d;
  }

  function coverHtml(entry, cls) {
    var icon = entry.audio ? 'fa-headphones' : 'fa-book';
    return '<span class="cal-cover ' + cls + '" title="' + esc(entry.title) + '">' +
      '<i class="fas ' + icon + '"></i>' +
      (entry.cover
        ? '<img src="' + esc(entry.cover) + '" alt="' + esc(entry.title) +
          '" title="' + esc(entry.title) + '" loading="lazy" onerror="this.remove()">'
        : '') +
      '</span>';
  }

  function detailRows(entries, note) {
    return '<div class="cal-detail-list">' + entries.map(function (e) {
      return '<div class="cal-detail-item">' + coverHtml(e, 'cal-cover-lg') +
        '<div class="cal-detail-text"><h4>' + esc(e.title) + '</h4>' +
        (e.author ? '<p>by ' + esc(e.author) + '</p>' : '') +
        '<span class="cal-detail-note">' + esc(note) + '</span></div>' +
        '<a href="' + esc(e.href) + '" class="btn btn-sm btn-outline">' +
        esc(e.label) + '</a></div>';
    }).join('') + '</div>';
  }

  function renderCalendar() {
    var host = document.getElementById('readingCalendar');
    if (!host) return;
    var year = calCursor.getFullYear();
    var month = calCursor.getMonth();
    var monthName = calCursor.toLocaleDateString(undefined,
      { month: 'long', year: 'numeric' });
    var todayKey = dayKey(new Date());
    var daysInMonth = new Date(year, month + 1, 0).getDate();
    var firstWeekday = new Date(year, month, 1).getDay(); // Sun = 0

    var monthFinished = 0;
    var monthActiveDays = 0;
    for (var d = 1; d <= daysInMonth; d++) {
      var key = dayKey(new Date(year, month, d));
      monthFinished += (finishedByDay[key] || []).length;
      if ((activityByDay[key] || []).length) monthActiveDays++;
    }

    var cells = '';
    for (var blank = 0; blank < firstWeekday; blank++) {
      cells += '<div class="cal-cell cal-cell-blank" aria-hidden="true"></div>';
    }
    for (var day = 1; day <= daysInMonth; day++) {
      var date = new Date(year, month, day);
      var dKey = dayKey(date);
      var done = finishedByDay[dKey] || [];
      var active = (activityByDay[dKey] || []).length > 0;
      var shown = done.slice(0, 2);
      var extra = done.length - shown.length;
      var titles = done.map(function (e) { return e.title; }).join(', ');
      var aria = date.toLocaleDateString(undefined,
        { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) +
        (done.length ? ': finished ' + titles : ': nothing finished') +
        (active ? '; reading activity' : '');
      cells += '<button type="button" class="cal-cell' +
        (dKey === todayKey ? ' is-today' : '') +
        (dKey === selectedDayKey ? ' is-selected' : '') +
        '" data-cal-day="' + dKey + '" aria-pressed="' +
        (dKey === selectedDayKey) + '" aria-label="' + esc(aria) + '"' +
        (titles ? ' title="' + esc(titles) + '"' : '') + '>' +
        '<span class="cal-day-row"><span class="cal-day-num">' + day + '</span>' +
        (active ? '<span class="cal-dot" title="Read or listened that day"></span>' : '') +
        '</span>' +
        (done.length
          ? '<span class="cal-covers">' +
            shown.map(function (e) { return coverHtml(e, ''); }).join('') +
            (extra > 0 ? '<span class="cal-more">+' + extra + '</span>' : '') +
            '</span>'
          : '') +
        '</button>';
    }
    var trailing = (7 - ((firstWeekday + daysInMonth) % 7)) % 7;
    for (var t = 0; t < trailing; t++) {
      cells += '<div class="cal-cell cal-cell-blank" aria-hidden="true"></div>';
    }

    // Selected-day detail under the grid.
    var selDate = parseDayKey(selectedDayKey);
    var selDone = finishedByDay[selectedDayKey] || [];
    var selHrefs = {};
    selDone.forEach(function (e) { selHrefs[e.href] = true; });
    var selActive = (activityByDay[selectedDayKey] || []).filter(function (e) {
      return !selHrefs[e.href];
    });
    var detail = '<div class="cal-detail"><h4>' +
      esc(selDate.toLocaleDateString(undefined,
        { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })) +
      '</h4>';
    if (selDone.length) {
      detail += detailRows(selDone, 'Finished');
    } else {
      detail += '<p class="cal-empty">No books finished on this day. ' +
        'Finish a book and it will appear here with its cover.</p>';
    }
    if (selActive.length) {
      detail += '<h5 class="cal-detail-sub">Also opened that day</h5>' +
        detailRows(selActive, 'Last opened');
    }
    detail += '</div>';

    host.innerHTML =
      '<div class="cal-header">' +
        '<h4 class="cal-title">' + esc(monthName) + '</h4>' +
        '<div class="cal-controls">' +
          '<button type="button" class="btn btn-sm btn-outline" data-cal-nav="-1" ' +
            'aria-label="Previous month"><i class="fas fa-chevron-left"></i></button>' +
          '<button type="button" class="btn btn-sm btn-outline" data-cal-nav="today">Today</button>' +
          '<button type="button" class="btn btn-sm btn-outline" data-cal-nav="1" ' +
            'aria-label="Next month"><i class="fas fa-chevron-right"></i></button>' +
        '</div>' +
      '</div>' +
      '<p class="cal-summary">' + monthFinished + ' book' +
        (monthFinished === 1 ? '' : 's') + ' finished in ' + esc(monthName) +
        (monthActiveDays
          ? ' \u00b7 ' + monthActiveDays + ' active day' +
            (monthActiveDays === 1 ? '' : 's')
          : '') +
      '</p>' +
      (monthFinished === 0
        ? '<p class="cal-empty">Nothing finished in ' + esc(monthName) +
          ' yet. <a href="books.html">Browse books</a> to find your next read.</p>'
        : '') +
      '<div class="cal-weekdays" aria-hidden="true">' +
        ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(function (w) {
          return '<span>' + w + '</span>';
        }).join('') +
      '</div>' +
      '<div class="cal-grid">' + cells + '</div>' +
      '<p class="cal-legend"><span class="cal-dot"></span> read or listened that day' +
        ' \u00b7 cover = finished that day</p>' +
      detail;

    host.onclick = function (e) {
      var nav = e.target.closest('[data-cal-nav]');
      if (nav) {
        var action = nav.getAttribute('data-cal-nav');
        if (action === 'today') {
          calCursor = new Date();
          calCursor.setDate(1);
          selectedDayKey = dayKey(new Date());
        } else {
          calCursor = new Date(calCursor.getFullYear(),
            calCursor.getMonth() + Number(action), 1);
          // Keep the same day-of-month selected, clamped to the month.
          var keepDay = Math.min(parseDayKey(selectedDayKey).getDate(),
            new Date(calCursor.getFullYear(), calCursor.getMonth() + 1, 0).getDate());
          selectedDayKey = dayKey(new Date(calCursor.getFullYear(),
            calCursor.getMonth(), keepDay));
        }
        renderCalendar();
        return;
      }
      var cell = e.target.closest('[data-cal-day]');
      if (cell) {
        selectedDayKey = cell.getAttribute('data-cal-day');
        renderCalendar();
      }
    };
  }

  async function fetchAll(makeQuery) {
    var rows = [], from = 0;
    for (;;) {
      var res = await makeQuery().range(from, from + 999);
      if (res.error) throw res.error;
      rows = rows.concat(res.data || []);
      if (!res.data || res.data.length < 1000) return rows;
      from += 1000;
    }
  }

  async function load() {
    var prof = await FMR.profile(currentUser);
    var lists = await fetchAll(function () {
      return FMR.sb.from('user_reading_lists')
        .select('book_id,list_type,added_at,book:books(id,title,author,cover_image_url,genre_id,genre:genres(name,color))')
        .eq('user_id', currentUser.id).order('book_id').order('list_type');
    });
    var uploads = await fetchAll(function () {
      return FMR.sb.from('user_library_books')
        .select('*,genre:genres(name,color)')
        .eq('user_id', currentUser.id).order('id');
    });

    var now = new Date();
    var finished = []; // {date} catalog read added_at + uploads finished_at
    var finishedCatalog = {}; // dedupe legacy duplicate read rows
    lists.forEach(function (r) {
      if (r.list_type === 'read' && !finishedCatalog[r.book_id]) {
        finishedCatalog[r.book_id] = true;
        finished.push(r.added_at);
      }
    });
    uploads.forEach(function (r) {
      if (FMR.uploadStatus(r) === 'read') finished.push(r.finished_at || r.added_at);
    });
    var totalRead = finished.length;
    var monthRead = 0, yearRead = 0;
    finished.forEach(function (value) {
      var d = value ? new Date(value) : null;
      if (!d || isNaN(d)) return;
      if (d.getFullYear() === now.getFullYear()) {
        yearRead++;
        if (d.getMonth() === now.getMonth()) monthRead++;
      }
    });

    // Calendar entries: covers for finished books + last-opened
    // activity. Cover failures degrade to the icon placeholder.
    var readBooks = lists.filter(function (r) {
      return r.list_type === 'read' && r.book;
    }).map(function (r) {
      if (!r.book.id) r.book.id = r.book_id;
      return r.book;
    });
    try { await FMR.applyCoverOverrides(readBooks); } catch (e) { /* keep catalog covers */ }
    var uploadCovers = await Promise.all(uploads.map(function (r) {
      if (FMR.uploadStatus(r) !== 'read' && !r.last_read_at) return null;
      return FMR.uploadCoverUrl(r).catch(function () { return null; });
    }));
    finishedEntries = [];
    finishedByDay = {};
    activityByDay = {};
    var calCatalogSeen = {}; // only 'read' rows count; favorites never do
    lists.forEach(function (r) {
      if (r.list_type !== 'read' || calCatalogSeen[r.book_id]) return;
      calCatalogSeen[r.book_id] = true;
      var date = validDate(r.added_at);
      if (!date || !r.book) return;
      finishedEntries.push({
        date: date, title: r.book.title || 'Untitled', author: r.book.author,
        cover: r.book.cover_image_url || null, audio: false,
        href: 'book-details.html?id=' + r.book_id, label: 'View',
      });
    });
    uploads.forEach(function (r, i) {
      var audio = /^(mp3|m4b)$/i.test(r.file_type || '');
      var entry = {
        title: r.title || 'Untitled', author: r.author,
        cover: uploadCovers[i] || null, audio: audio,
        href: (audio ? 'listen.html?id=' : 'reader.html?id=') + r.id,
        label: audio ? 'Listen' : 'Read',
      };
      if (FMR.uploadStatus(r) === 'read') {
        var doneDate = validDate(r.finished_at || r.added_at);
        if (doneDate) {
          finishedEntries.push(Object.assign({ date: doneDate }, entry));
        }
      }
      var activeDate = validDate(r.last_read_at);
      if (activeDate) {
        var aKey = dayKey(activeDate);
        (activityByDay[aKey] = activityByDay[aKey] || []).push(entry);
      }
    });
    finishedEntries.sort(function (a, b) { return a.date - b.date; });
    finishedEntries.forEach(function (e) {
      var key = dayKey(e.date);
      (finishedByDay[key] = finishedByDay[key] || []).push(e);
    });

    var monthlyGoal = (prof && prof.monthly_goal) || 12;
    var yearlyGoal = (prof && prof.yearly_goal) || 50;
    var monthPct = Math.round(monthRead / monthlyGoal * 100);
    var yearPct = Math.round(yearRead / yearlyGoal * 100);

    // Shelf counts (catalog shelves + uploaded books).
    var shelfCounts = { want_to_read: 0, currently_reading: 0, read: 0, favorites: 0 };
    var countedStatus = {}; // one status count per catalog book
    lists.forEach(function (r) {
      if (r.list_type === 'favorites') { shelfCounts.favorites++; return; }
      if (r.list_type in shelfCounts && !countedStatus[r.book_id]) {
        countedStatus[r.book_id] = true;
        shelfCounts[r.list_type]++;
      }
    });
    uploads.forEach(function (r) {
      shelfCounts[FMR.uploadStatus(r)]++;
      if (FMR.uploadIsFavorite(r)) shelfCounts.favorites++;
    });
    var uploadsFinished = uploads.filter(function (r) {
      return FMR.uploadStatus(r) === 'read';
    }).length;

    // Genre preferences: finished + currently reading, catalog + uploads.
    var genreCounts = {};
    function countGenre(genre) {
      if (!genre || !genre.name) return;
      if (!genreCounts[genre.name]) {
        genreCounts[genre.name] = { name: genre.name, color: genre.color, count: 0 };
      }
      genreCounts[genre.name].count++;
    }
    var genreCounted = {};
    lists.forEach(function (r) {
      if ((r.list_type === 'read' || r.list_type === 'currently_reading') &&
          r.book && !genreCounted[r.book_id]) {
        genreCounted[r.book_id] = true;
        countGenre(r.book.genre);
      }
    });
    uploads.forEach(function (r) {
      var s = FMR.uploadStatus(r);
      if (s === 'read' || s === 'currently_reading') countGenre(r.genre);
    });
    var genreData = Object.values(genreCounts)
      .sort(function (a, b) { return b.count - a.count; }).slice(0, 10);
    var maxGenre = genreData.length ? genreData[0].count : 1;

    // Recent activity: catalog adds + uploads (finish date when finished).
    var activity = lists.filter(function (r) { return r.book; }).map(function (r) {
      return {
        title: r.book.title, author: r.book.author, listType: r.list_type,
        date: r.added_at, href: 'book-details.html?id=' + r.book_id, label: 'View',
      };
    }).concat(uploads.map(function (r) {
      var audio = /^(mp3|m4b)$/i.test(r.file_type || '');
      return {
        title: r.title, author: r.author, listType: FMR.uploadStatus(r),
        date: r.finished_at || r.added_at,
        href: (audio ? 'listen.html?id=' : 'reader.html?id=') + r.id,
        label: audio ? 'Listen' : 'Read',
      };
    })).sort(function (a, b) {
      return new Date(b.date || 0) - new Date(a.date || 0);
    }).slice(0, 10);

    function statCard(number, label, change) {
      return '<div class="stat-card"><div class="stat-number">' + number + '</div>' +
        '<div class="stat-label">' + esc(label) + '</div>' +
        (change ? '<div class="stat-change">' + esc(change) + '</div>' : '') + '</div>';
    }

    var genreRows = genreData.length
      ? '<div class="space-y-3">' + genreData.map(function (g) {
          return '<div class="flex justify-between items-center">' +
            '<div class="flex items-center gap-2">' +
            '<div style="width:12px;height:12px;background:' + esc(g.color || '#f97316') +
            ';border-radius:50%;"></div><span>' + esc(g.name) + '</span></div>' +
            '<div class="flex items-center gap-2"><div class="bar-track" style="width:60px;">' +
            '<div class="bar-fill" style="width:' + Math.round(g.count / maxGenre * 100) +
            '%;background:' + esc(g.color || '#f97316') + ';"></div></div>' +
            '<span style="font-size:0.8rem;color:var(--text-secondary);">' + g.count + '</span>' +
            '</div></div>';
        }).join('') + '</div>'
      : '<p class="text-center text-secondary">No reading data yet. ' +
        'Start reading to see your genre preferences!</p>';

    var activityRows = activity.length
      ? '<div class="grid grid-1">' + activity.map(function (a) {
          var label = FMR.LIST_LABELS[a.listType]
            || String(a.listType || '').replace(/_/g, ' ');
          return '<div class="flex items-center gap-3" style="border:1px solid var(--border-light);' +
            'border-radius:var(--radius-md);margin-bottom:0.5rem;padding:0.75rem;">' +
            '<div style="width:40px;height:50px;background:linear-gradient(135deg,var(--primary-color),' +
            'var(--secondary-color));border-radius:var(--radius-sm);display:flex;align-items:center;' +
            'justify-content:center;color:white;"><i class="fas fa-book"></i></div>' +
            '<div style="flex:1;"><h4 style="font-size:0.9rem;margin-bottom:0.25rem;">' + esc(a.title) + '</h4>' +
            '<p style="font-size:0.8rem;color:var(--text-secondary);margin-bottom:0.25rem;">by ' +
            esc(a.author) + '</p>' +
            '<div class="flex items-center gap-2">' +
            '<span style="font-size:0.8rem;padding:0.25rem 0.5rem;background:var(--bg-secondary);' +
            'border-radius:var(--radius-sm);color:var(--text-secondary);">' + esc(label) + '</span>' +
            '<span style="font-size:0.8rem;color:var(--text-light);">' + esc(fmtDate(a.date)) + '</span>' +
            '</div></div>' +
            '<div><a href="' + esc(a.href) + '" class="btn btn-sm btn-outline">' + esc(a.label) + '</a></div>' +
            '</div>';
        }).join('') + '</div>'
      : '<p class="text-center text-secondary">No recent activity. Start adding books to your lists!</p>';

    area.innerHTML =
      '<div class="stats-grid">' +
        statCard(totalRead, 'Total Books Read', '+' + monthRead + ' this month') +
        statCard(monthlyGoal, 'Monthly Goal', monthPct + '% complete') +
        statCard(yearlyGoal, 'Yearly Goal', yearPct + '% complete') +
      '</div>' +
      '<div class="stats-grid">' +
        statCard(shelfCounts.want_to_read, 'Want to Read') +
        statCard(shelfCounts.currently_reading, 'Currently Reading') +
        statCard(shelfCounts.read, 'Finished') +
        statCard(shelfCounts.favorites, 'Favorites') +
        statCard(uploads.length, 'Uploaded Books', uploadsFinished + ' finished') +
      '</div>' +
      '<div class="grid grid-2">' +
        '<div class="card"><div class="card-header"><h3>Monthly Reading Progress</h3></div>' +
        '<div class="card-body">' +
          '<div class="mb-4"><div class="flex justify-between items-center" style="margin-bottom:0.5rem;">' +
          '<span>This Month: ' + monthRead + ' / ' + monthlyGoal + ' books</span>' +
          '<span>' + monthPct + '%</span></div>' +
          '<div class="progress-track"><div class="progress-fill" style="width:' +
          Math.min(100, monthPct) + '%"></div></div></div>' +
          '<div class="mb-4"><div class="flex justify-between items-center" style="margin-bottom:0.5rem;">' +
          '<span>This Year: ' + yearRead + ' / ' + yearlyGoal + ' books</span>' +
          '<span>' + yearPct + '%</span></div>' +
          '<div class="progress-track"><div class="progress-fill" style="width:' +
          Math.min(100, yearPct) + '%"></div></div></div>' +
        '</div></div>' +
        '<div class="card"><div class="card-header"><h3>Favorite Genres</h3></div>' +
        '<div class="card-body">' + genreRows + '</div></div>' +
      '</div>' +
      '<div class="card mt-4"><div class="card-header"><h3>Reading Calendar</h3></div>' +
      '<div class="card-body"><div id="readingCalendar"></div></div></div>' +
      '<div class="card mt-4"><div class="card-header"><h3>Recent Activity</h3></div>' +
      '<div class="card-body">' + activityRows + '</div></div>' +
      '<div class="card mt-4"><div class="card-header"><h3>Reading Goals</h3></div>' +
      '<div class="card-body"><form id="goalsForm"><div class="grid grid-2 gap-4">' +
        '<div class="form-group"><label for="monthly_goal" class="form-label">Monthly Reading Goal</label>' +
        '<input type="number" id="monthly_goal" class="form-input" value="' + monthlyGoal +
        '" min="1" max="100"></div>' +
        '<div class="form-group"><label for="yearly_goal" class="form-label">Yearly Reading Goal</label>' +
        '<input type="number" id="yearly_goal" class="form-input" value="' + yearlyGoal +
        '" min="1" max="500"></div>' +
      '</div><div class="form-group"><button type="submit" class="btn btn-primary" id="goalsBtn">' +
      '<i class="fas fa-save"></i> Update Goals</button></div></form></div></div>';

    renderCalendar();

    document.getElementById('goalsForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var monthly = parseInt(document.getElementById('monthly_goal').value, 10);
      var yearly = parseInt(document.getElementById('yearly_goal').value, 10);
      if (!(monthly >= 1 && monthly <= 100) || !(yearly >= 1 && yearly <= 500)) {
        FMR.toast('Monthly goal must be 1–100 and yearly goal 1–500.', 'error');
        return;
      }
      var btn = document.getElementById('goalsBtn');
      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving…';
      var res = await FMR.sb.from('profiles')
        .update({ monthly_goal: monthly, yearly_goal: yearly })
        .eq('id', currentUser.id);
      if (res.error) {
        FMR.fail(res.error, 'Could not update goals.');
        btn.disabled = false;
        btn.innerHTML = '<i class="fas fa-save"></i> Update Goals';
        return;
      }
      FMR.toast('Reading goals updated.', 'success');
      load().catch(function (err) { FMR.fail(err); });
    });
  }

  FMR.requireAuth().then(function (u) {
    if (!u) return;
    currentUser = u;
    load().catch(function (err) {
      FMR.fail(err, 'Could not load analytics.');
      area.innerHTML = '<div class="fmr-empty">Could not load analytics.</div>';
    });
  });
})();
