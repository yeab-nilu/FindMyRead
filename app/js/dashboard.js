// FindMyRead dashboard (Part 2 rebuild): action-focused —
// Continue Reading hero, recommendations row, goal/calendar/
// shelves/recently-finished widgets. Inside the library shell.
(function () {
  'use strict';

  // ---- Pure helpers (also exposed for tests) ----------------------
  function greetingForHour(hour) {
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }
  function isAudio(row) {
    var t = String((row && row.file_type) || '').toLowerCase();
    return t === 'mp3' || t === 'm4b';
  }
  function progressOf(row) {
    return Math.max(0, Math.min(100, Number(row && row.progress_percent) || 0));
  }
  // In-progress uploads, most recently read first. statusOf is
  // injected so this stays pure/testable.
  function pickContinue(uploads, statusOf) {
    return (uploads || []).filter(function (row) {
      var p = progressOf(row);
      return statusOf(row) !== 'read' &&
        (statusOf(row) === 'currently_reading' || (p >= 1 && p <= 99));
    }).slice().sort(function (a, b) {
      var da = new Date(a.last_read_at || a.added_at || 0).getTime() || 0;
      var db = new Date(b.last_read_at || b.added_at || 0).getTime() || 0;
      return db - da;
    });
  }
  // Onboarding shows only for a brand-new reader: no lists, no
  // uploads, no favorite genres picked, and not dismissed before.
  function shouldShowOnboarding(state) {
    state = state || {};
    return !state.dismissed && !(state.listCount > 0) &&
      !(state.uploadCount > 0) &&
      !(state.favoriteGenres && state.favoriteGenres.length);
  }
  if (typeof window !== 'undefined') {
    window.FMRDashboard = {
      greetingForHour: greetingForHour, pickContinue: pickContinue,
      shouldShowOnboarding: shouldShowOnboarding,
    };
  }
  if (typeof document === 'undefined') return;

  FMRLibraryShell.render('dashboard');
  function el(id) { return document.getElementById(id); }
  function esc(s) { return FMR.esc(s == null ? '' : s); }
  function openHref(row) {
    return (isAudio(row) ? 'listen.html?id=' : 'reader.html?id=') +
      encodeURIComponent(row.id);
  }
  function coverHtml(url, cls) {
    return '<div class="' + cls + '">' + (url
      ? '<img src="' + esc(url) + '" alt="" loading="lazy">'
      : '<i class="fas fa-book"></i>') + '</div>';
  }

  function renderHero(row, coverUrl) {
    var hero = el('continueHero');
    if (!row) {
      hero.innerHTML = '<div class="dash-hero-empty">' +
        '<p class="dash-hero-kicker">Start reading</p>' +
        '<h2>Nothing in progress yet</h2>' +
        '<p class="dash-hero-author">Add a book of your own, or browse the catalog and pick your next read.</p>' +
        '<div class="dash-hero-actions">' +
        '<a class="btn btn-primary" href="my-library.html"><i class="fas fa-plus"></i> Add book</a>' +
        '<a class="btn btn-secondary" href="books.html">Browse books</a></div></div>';
      return;
    }
    var p = Math.round(progressOf(row));
    hero.innerHTML = '<div class="dash-hero-inner">' +
      coverHtml(coverUrl, 'dash-hero-cover') +
      '<div class="flex-1">' +
        '<p class="dash-hero-kicker">' + (isAudio(row) ? 'Continue listening' : 'Continue reading') + '</p>' +
        '<h2>' + esc(row.title || 'Untitled') + '</h2>' +
        '<p class="dash-hero-author">by ' + esc(row.author || 'Unknown author') + '</p>' +
        '<div class="dash-progress"><span style="width:' + p + '%"></span></div>' +
        '<p class="dash-hero-meta">' + p + '% ' + (isAudio(row) ? 'listened' : 'read') + '</p>' +
        '<div class="dash-hero-actions">' +
          '<a class="btn btn-primary" href="' + openHref(row) + '">' +
            '<i class="fas ' + (isAudio(row) ? 'fa-headphones' : 'fa-book-open') + '"></i> Continue</a>' +
          '<a class="btn btn-secondary" href="my-library.html">My Library</a>' +
        '</div></div></div>';
  }

  function renderContinueRow(rows, covers) {
    var wrap = el('continueRowWrap');
    if (!rows.length) { wrap.hidden = true; return; }
    wrap.hidden = false;
    el('continueRow').innerHTML = rows.map(function (row, i) {
      var p = Math.round(progressOf(row));
      return '<a class="dash-book-card" href="' + openHref(row) + '">' +
        '<div class="dash-book-cover">' + (covers[i]
          ? '<img src="' + esc(covers[i]) + '" alt="" loading="lazy">'
          : '<i class="fas fa-book"></i>') +
          '<span class="dash-book-pct">' + p + '%</span></div>' +
        '<h4>' + esc(row.title || 'Untitled') + '</h4>' +
        '<p class="dash-book-sub">' + esc(row.author || '') + '</p></a>';
    }).join('');
  }

  function renderRecommendations(recs) {
    var row = el('recRow');
    if (!recs.length) {
      row.innerHTML = '<div class="dash-empty-row">No recommendations yet — ' +
        'mark a few books Finished and we will suggest what to read next.' +
        '<a class="btn btn-primary btn-sm" href="recommendations.html">Get recommendations</a></div>';
      return;
    }
    row.innerHTML = recs.map(function (r) {
      var b = r.book || {};
      var rating = Number(b.average_rating) || 0;
      return '<a class="dash-book-card" href="book-details.html?id=' + r.book_id + '">' +
        coverHtml(b.cover_image_url, 'dash-book-cover') +
        '<h4>' + esc(b.title || 'Unknown book') + '</h4>' +
        '<p class="dash-book-sub">' + esc(b.author || '') +
          (rating ? ' · ★ ' + rating.toFixed(1) : '') + '</p>' +
        (r.reason ? '<p class="dash-book-reason">' + esc(r.reason) + '</p>' : '') +
        '</a>';
    }).join('');
  }

  function renderGoal(doneMonth, goalMonth, doneYear, goalYear) {
    var pct = goalMonth > 0 ? Math.round(doneMonth / goalMonth * 100) : 0;
    el('monthlyGoalText').textContent = doneMonth + ' / ' + goalMonth + ' books';
    el('monthlyGoalPct').textContent = pct + '%';
    el('monthlyGoalBar').style.width = Math.min(pct, 100) + '%';
    el('yearlyGoalText').textContent =
      'Yearly goal: ' + doneYear + ' / ' + goalYear + ' books';
  }

  function renderMiniCalendar(finishedDates, now) {
    var year = now.getFullYear(), month = now.getMonth();
    el('miniCalTitle').textContent = now.toLocaleDateString(undefined,
      { month: 'long', year: 'numeric' });
    var readDays = {};
    finishedDates.forEach(function (d) {
      if (d.getFullYear() === year && d.getMonth() === month) readDays[d.getDate()] = true;
    });
    var first = new Date(year, month, 1).getDay();
    var days = new Date(year, month + 1, 0).getDate();
    var html = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(function (d) {
      return '<div class="dow">' + d + '</div>';
    }).join('');
    for (var i = 0; i < first; i++) html += '<div></div>';
    for (var day = 1; day <= days; day++) {
      html += '<div class="day' + (readDays[day] ? ' read' : '') +
        (day === now.getDate() ? ' today' : '') + '">' + day +
        (readDays[day] ? '<span class="dot"></span>' : '') + '</div>';
    }
    el('miniCalendar').innerHTML = html;
    var n = Object.keys(readDays).length;
    el('miniCalNote').textContent = n
      ? 'You finished books on ' + n + (n === 1 ? ' day' : ' days') + ' this month.'
      : 'Finish a book and it will light up here.';
  }

  function renderShelves(counts, libraryTotal) {
    var shelves = [
      ['want_to_read', 'Want to Read'], ['currently_reading', 'Currently Reading'],
      ['read', 'Finished'], ['favorites', 'Favorites'],
    ];
    el('shelfSummary').innerHTML =
      '<a class="dash-shelf-link" href="my-library.html"><span>My Library</span>' +
        '<span class="dash-shelf-count">' + libraryTotal + '</span></a>' +
      shelves.map(function (s) {
        return '<a class="dash-shelf-link" href="reading-lists.html?list=' + s[0] +
          '"><span>' + s[1] + '</span><span class="dash-shelf-count">' +
          (counts[s[0]] || 0) + '</span></a>';
      }).join('');
  }

  function renderRecentlyFinished(items) {
    var body = el('recentFinished');
    if (!items.length) {
      body.innerHTML = '<p class="dash-muted">Nothing finished yet — books you ' +
        'mark Finished will show here.</p>' +
        '<a class="btn btn-outline btn-sm" href="books.html">Browse books</a>';
      return;
    }
    body.innerHTML = items.map(function (item) {
      return '<a class="dash-finished-row" href="' + item.href + '">' +
        '<div class="dash-thumb">' + (item.coverUrl
          ? '<img src="' + esc(item.coverUrl) + '" alt="" loading="lazy">'
          : '<i class="fas fa-book"></i>') + '</div>' +
        '<div class="flex-1"><h4>' + esc(item.title) + '</h4>' +
        '<p>' + esc(item.author || '') + '</p></div></a>';
    }).join('');
  }

  function renderEmpty() {
    el('welcomeHeading').textContent = greetingForHour(new Date().getHours()) + '!';
    renderHero(null);
    renderContinueRow([], []);
    renderRecommendations([]);
    renderGoal(0, 12, 0, 50);
    renderMiniCalendar([], new Date());
    renderShelves({}, 0);
    renderRecentlyFinished([]);
  }


  // ---- Onboarding (new readers) -----------------------------------
  var onboarding = null; // {user, profile, step, genres:Set, marked:{}}
  function onboardingKey(u) { return 'fmr-onboarding-done-' + u.id; }
  function onboardingDismissed(u) {
    try { return !!localStorage.getItem(onboardingKey(u)); }
    catch (e) { return false; }
  }
  function finishOnboarding(reload) {
    if (!onboarding) return;
    try { localStorage.setItem(onboardingKey(onboarding.user), '1'); }
    catch (e) { /* private mode: lists/genres now exist anyway */ }
    var card = el('onboardingCard');
    if (card) card.remove();
    var u = onboarding.user;
    onboarding = null;
    if (reload) load(u);
  }
  function onboardingShell(step, title, text, body, footer) {
    var dots = [1, 2, 3].map(function (n) {
      return '<span class="onb-dot' + (n === step ? ' is-active' : '') +
        '" aria-hidden="true"></span>';
    }).join('');
    return '<div class="onb-head"><div>' +
      '<p class="dash-hero-kicker">Welcome to FindMyRead · Step ' + step + ' of 3</p>' +
      '<h2>' + esc(title) + '</h2><p class="dash-hero-author">' + esc(text) + '</p></div>' +
      '<button type="button" class="onb-close" data-onb="dismiss" ' +
        'aria-label="Dismiss setup"><i class="fas fa-xmark"></i></button></div>' +
      '<div class="onb-dots" aria-hidden="true">' + dots + '</div>' +
      '<div class="onb-body">' + body + '</div>' +
      '<div class="onb-foot">' + footer + '</div>';
  }
  function renderOnboarding() {
    var card = el('onboardingCard');
    if (!card || !onboarding) return;
    if (onboarding.step === 1) {
      card.innerHTML = onboardingShell(1, 'What do you like to read?',
        'Pick a few favorite genres — recommendations start from these.',
        '<div class="onb-chips" id="onbGenres"><div class="fmr-skeleton-line" role="status" aria-label="Loading genres"></div></div>',
        '<button type="button" class="btn btn-ghost" data-onb="skip">Skip</button>' +
        '<button type="button" class="btn btn-primary" data-onb="save-genres">Save &amp; continue</button>');
      FMR.genres().then(function (genres) {
        var host = el('onbGenres');
        if (!host || !onboarding || onboarding.step !== 1) return;
        host.innerHTML = genres.map(function (g) {
          var on = onboarding.genres.has(g.name);
          return '<button type="button" class="onb-chip' + (on ? ' is-on' : '') +
            '" data-onb-genre="' + esc(g.name) + '" aria-pressed="' + on + '">' +
            esc(g.name) + '</button>';
        }).join('') || '<p class="dash-muted">No genres available yet.</p>';
      });
    } else if (onboarding.step === 2) {
      card.innerHTML = onboardingShell(2, 'Books you have already read',
        'Tap a book to mark it Finished, tap the heart for a Favorite. ' +
        'This teaches recommendations your taste.',
        '<div id="onbBooks">' + FMR.skeletonCards(6) + '</div>',
        '<button type="button" class="btn btn-ghost" data-onb="skip">Skip</button>' +
        '<button type="button" class="btn btn-primary" data-onb="to-step-3">Continue</button>');
      FMR.sb.from('books')
        .select('id, title, author, cover_image_url, average_rating, total_reviews')
        .order('total_reviews', { ascending: false })
        .order('average_rating', { ascending: false })
        .limit(12)
        .then(function (res) {
          var host = el('onbBooks');
          if (!host || !onboarding || onboarding.step !== 2) return;
          var books = (res && res.data) || [];
          if (!books.length) {
            host.innerHTML = FMR.emptyState({
              icon: 'fa-book', title: 'The catalog is empty',
              text: 'Import popular books first, then mark what you have read.',
              actionLabel: 'Import books', actionHref: 'import.html',
              actionIcon: 'fa-download',
            });
            return;
          }
          host.innerHTML = '<div class="onb-book-grid">' + books.map(function (b) {
            var m = onboarding.marked[b.id] || {};
            return '<div class="onb-book' + (m.read ? ' is-read' : '') + '">' +
              '<button type="button" class="onb-book-main" data-onb-read="' + b.id +
                '" aria-pressed="' + !!m.read + '" aria-label="Mark ' +
                esc(b.title) + ' as finished">' +
                (b.cover_image_url
                  ? '<img src="' + esc(b.cover_image_url) + '" alt="" loading="lazy">'
                  : '<i class="fas fa-book"></i>') +
                (m.read ? '<span class="onb-read-badge"><i class="fas fa-check"></i> Finished</span>' : '') +
              '</button>' +
              '<button type="button" class="onb-fav' + (m.fav ? ' is-on' : '') +
                '" data-onb-fav="' + b.id + '" aria-pressed="' + !!m.fav +
                '" aria-label="Favorite ' + esc(b.title) + '">' +
                '<i class="' + (m.fav ? 'fas' : 'far') + ' fa-heart"></i></button>' +
              '<h4>' + esc(b.title) + '</h4><p>' + esc(b.author || '') + '</p></div>';
          }).join('') + '</div>';
        })
        .catch(function () {
          var host = el('onbBooks');
          if (host) host.innerHTML = '<p class="dash-muted">Could not load books — you can skip this step.</p>';
        });
    } else {
      var readCount = Object.keys(onboarding.marked).filter(function (id) {
        return onboarding.marked[id].read;
      }).length;
      card.innerHTML = onboardingShell(3, 'You are all set',
        (onboarding.genres.size
          ? onboarding.genres.size + ' favorite genre' +
            (onboarding.genres.size === 1 ? '' : 's') + ' saved. '
          : '') +
        (readCount
          ? readCount + ' finished book' + (readCount === 1 ? '' : 's') +
            ' marked. '
          : '') +
        'Generate your first recommendations now.',
        '',
        '<button type="button" class="btn btn-ghost" data-onb="dismiss">Later</button>' +
        '<button type="button" class="btn btn-primary" data-onb="generate">' +
          '<i class="fas fa-magic"></i> Generate recommendations</button>');
    }
  }
  function maybeShowOnboarding(u, prof, lists, uploads) {
    if (onboarding || el('onboardingCard')) return;
    var prefs = (prof && prof.reading_preferences) || {};
    if (!shouldShowOnboarding({
      dismissed: onboardingDismissed(u),
      listCount: (lists || []).length,
      uploadCount: (uploads || []).length,
      favoriteGenres: prefs.favorite_genres || [],
    })) return;
    onboarding = {
      user: u, profile: prof || {}, step: 1,
      genres: new Set(), marked: {},
    };
    var card = document.createElement('section');
    card.id = 'onboardingCard';
    card.className = 'dash-hero onb-card';
    card.setAttribute('aria-label', 'Set up your library');
    var hero = el('continueHero');
    hero.parentNode.insertBefore(card, hero);
    card.addEventListener('click', function (e) {
      var genreBtn = e.target.closest('[data-onb-genre]');
      if (genreBtn) {
        var name = genreBtn.getAttribute('data-onb-genre');
        if (onboarding.genres.has(name)) onboarding.genres.delete(name);
        else onboarding.genres.add(name);
        genreBtn.classList.toggle('is-on');
        genreBtn.setAttribute('aria-pressed', onboarding.genres.has(name));
        return;
      }
      var readBtn = e.target.closest('[data-onb-read]');
      var favBtn = e.target.closest('[data-onb-fav]');
      if (readBtn || favBtn) {
        var id = Number((readBtn || favBtn).getAttribute(
          readBtn ? 'data-onb-read' : 'data-onb-fav'));
        var m = onboarding.marked[id] ||
          (onboarding.marked[id] = { read: false, fav: false });
        var btn = readBtn || favBtn;
        btn.disabled = true;
        var turningOn = readBtn ? !m.read : !m.fav;
        var type = readBtn ? 'read' : 'favorites';
        var action = turningOn
          ? FMR.addToList(id, type, { silent: true })
          : FMR.removeFromList(id, type);
        action.then(function (ok) {
          btn.disabled = false;
          if (!ok) return;
          if (readBtn) m.read = turningOn; else m.fav = turningOn;
          renderOnboarding();
        });
        return;
      }
      var act = e.target.closest('[data-onb]');
      if (!act || !onboarding) return;
      var what = act.getAttribute('data-onb');
      if (what === 'dismiss') { finishOnboarding(false); return; }
      if (what === 'skip') {
        onboarding.step = Math.min(3, onboarding.step + 1);
        renderOnboarding();
        return;
      }
      if (what === 'to-step-3') {
        onboarding.step = 3;
        renderOnboarding();
        return;
      }
      if (what === 'save-genres') {
        act.disabled = true;
        var prefs2 = Object.assign({}, onboarding.profile.reading_preferences || {}, {
          favorite_genres: Array.from(onboarding.genres),
        });
        FMR.sb.from('profiles')
          .update({ reading_preferences: prefs2 })
          .eq('id', onboarding.user.id)
          .then(function (res) {
            if (res && res.error) {
              FMR.fail(res.error, 'Could not save your genres.');
            } else if (onboarding.genres.size) {
              FMR.toast('Favorite genres saved.', 'success');
            }
            if (!onboarding) return;
            onboarding.profile.reading_preferences = prefs2;
            onboarding.step = 2;
            renderOnboarding();
          })
          .catch(function (err) {
            FMR.fail(err, 'Could not save your genres.');
            if (onboarding) { onboarding.step = 2; renderOnboarding(); }
          });
        return;
      }
      if (what === 'generate') {
        act.disabled = true;
        act.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Generating…';
        var done = function () { finishOnboarding(true); };
        if (window.FMR_RECS && FMR_RECS.generate) {
          FMR_RECS.generate(onboarding.user.id).then(function () {
            FMR.toast('Your recommendations are ready.', 'success');
            done();
          }).catch(function (err) {
            FMR.fail(err, 'Could not generate recommendations.');
            done();
          });
        } else {
          finishOnboarding(false);
          window.location.href = 'recommendations.html';
        }
      }
    });
    renderOnboarding();
  }

  function load(u) {
    var now = new Date();
    Promise.all([
      FMR.profile(u),
      FMR.sb.from('user_reading_lists')
        .select('book_id, list_type, added_at, book:books(id,title,author,cover_image_url)')
        .eq('user_id', u.id),
      FMR.sb.from('user_library_books').select('*').eq('user_id', u.id),
      FMR.sb.from('book_recommendations')
        .select('*, book:books(*, genre:genres(name,color))')
        .eq('user_id', u.id).order('confidence', { ascending: false }).limit(8),
    ]).then(function (results) {
      var prof = results[0] || {};
      var lists = (results[1] && results[1].data) || [];
      var uploads = (results[2] && results[2].data) || [];
      var recs = ((results[3] && results[3].data) || []).filter(function (r) { return r.book; });
      results.slice(1).forEach(function (res) {
        if (res && res.error && window.console) console.error(res.error);
      });

      var name = prof.first_name || prof.username || (u.email || 'reader').split('@')[0];
      el('welcomeHeading').textContent =
        greetingForHour(now.getHours()) + ', ' + name + '!';

      maybeShowOnboarding(u, prof, lists, uploads);

      // Counts / finished dates (catalog + uploads, deduped status).
      var counts = {}, distinct = {}, counted = {}, finishedDates = [];
      var finishedMonth = 0, finishedYear = 0, recent = [];
      function noteFinished(dateVal, item) {
        var d = new Date(dateVal);
        if (isNaN(d)) return;
        finishedDates.push(d);
        if (d.getFullYear() === now.getFullYear()) {
          finishedYear++;
          if (d.getMonth() === now.getMonth()) finishedMonth++;
        }
        if (item) { item.date = d; recent.push(item); }
      }
      lists.forEach(function (row) {
        if (row.list_type === 'favorites' || !counted[row.book_id]) {
          counts[row.list_type] = (counts[row.list_type] || 0) + 1;
          if (row.list_type !== 'favorites') counted[row.book_id] = true;
        }
        distinct[row.book_id] = true;
        if (row.list_type === 'read') {
          noteFinished(row.added_at, row.book ? {
            title: row.book.title, author: row.book.author,
            coverUrl: row.book.cover_image_url, bookRef: row.book,
            href: 'book-details.html?id=' + row.book_id,
          } : null);
        }
      });
      uploads.forEach(function (row) {
        var status = FMR.uploadStatus(row);
        counts[status] = (counts[status] || 0) + 1;
        if (FMR.uploadIsFavorite(row)) counts.favorites = (counts.favorites || 0) + 1;
        if (status === 'read') {
          noteFinished(row.finished_at || row.added_at, {
            title: row.title, author: row.author, coverUrl: null,
            uploadRef: row, href: 'my-library.html',
          });
        }
      });

      renderGoal(finishedMonth,
        Number(prof.monthly_goal) > 0 ? Number(prof.monthly_goal) : 12,
        finishedYear,
        Number(prof.yearly_goal) > 0 ? Number(prof.yearly_goal) : 50);
      renderMiniCalendar(finishedDates, now);
      renderShelves(counts, Object.keys(distinct).length + uploads.length);

      // Continue hero + row.
      var inProgress = pickContinue(uploads, FMR.uploadStatus);
      var heroRow = inProgress[0] || null;
      var rest = inProgress.slice(1, 9);
      var coversP = Promise.all(inProgress.slice(0, 9).map(function (row) {
        return FMR.uploadCoverUrl(row).catch(function () { return null; });
      })).then(function (covers) {
        renderHero(heroRow, covers[0] || null);
        renderContinueRow(rest, covers.slice(1));
      });

      var recsP = FMR.applyCoverOverrides(recs.map(function (r) { return r.book; }))
        .then(function () { renderRecommendations(recs); });

      recent.sort(function (a, b) { return b.date - a.date; });
      recent = recent.slice(0, 5);
      var recentP = FMR.applyCoverOverrides(
        recent.filter(function (i) { return i.bookRef; })
          .map(function (i) { return i.bookRef; }))
        .then(function () {
          recent.forEach(function (i) {
            if (i.bookRef) i.coverUrl = i.bookRef.cover_image_url;
          });
          return Promise.all(recent.filter(function (i) { return i.uploadRef; })
            .map(function (i) {
              return FMR.uploadCoverUrl(i.uploadRef).then(function (url) { i.coverUrl = url; });
            }));
        }).then(function () { renderRecentlyFinished(recent); });

      return Promise.all([coversP, recsP, recentP]);
    }).catch(function (err) {
      FMR.fail(err, 'Could not load your dashboard.');
      renderEmpty();
    });
  }

  if (!FMR.configured || !FMR.sb) {
    renderEmpty();
  } else {
    FMR.requireAuth().then(function (u) {
      if (!u) return;
      window.addEventListener('fmr:cover-changed', function () { load(u); });
      load(u);
    });
  }
})();
