// FindMyRead audiobook player (static/Supabase port of listen.php +
// assets/js/listen.js): MP3 / M4B with resume, speed and sleep timer.
//
// listen.html?id=<user_library_books id>. The audio streams from a
// 4-hour Supabase signed URL; progress is saved back to
// user_library_books with the same rules actions/save-audio-progress.php
// applied: starting a book moves it to Currently Reading, reaching
// >=98% marks it Finished (which feeds analytics/recommendations).
(function () {
  'use strict';

  var AUDIO_TYPES = ['mp3', 'm4b', 'm4a'];
  var SIGNED_URL_SECONDS = 3600 * 4;

  var FMR = window.FMR;

  var audio = document.getElementById('audiobook');
  var playBtn = document.getElementById('playBtn');
  var seekBar = document.getElementById('seekBar');
  var currentTimeEl = document.getElementById('currentTime');
  var durationTimeEl = document.getElementById('durationTime');
  var statusEl = document.getElementById('listenStatus');
  var speedSelect = document.getElementById('speedSelect');
  var sleepSelect = document.getElementById('sleepSelect');

  var book = null;          // user_library_books row
  var coverUrl = null;
  var sleepTimer = null;
  var seeking = false;
  var lastSaved = 0;
  var saveInFlight = false;
  var finishedSaved = false;

  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '--:--';
    seconds = Math.floor(seconds);
    var h = Math.floor(seconds / 3600);
    var m = Math.floor((seconds % 3600) / 60);
    var s = seconds % 60;
    var mm = h > 0 && m < 10 ? '0' + m : '' + m;
    var ss = s < 10 ? '0' + s : '' + s;
    return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  function formatFileSize(bytes) {
    bytes = Number(bytes) || 0;
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
    if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
    return bytes + ' B';
  }

  function setControlsEnabled(enabled) {
    ['backBtn', 'playBtn', 'forwardBtn', 'restartBtn', 'finishBtn',
     'seekBar', 'speedSelect', 'sleepSelect'].forEach(function (id) {
      document.getElementById(id).disabled = !enabled;
    });
  }

  function showError(message) {
    document.getElementById('listenTitle').textContent = 'Audiobook unavailable';
    document.getElementById('readerTitle').textContent = 'Audiobook unavailable';
    statusEl.textContent = '';
    document.getElementById('listenErrorText').textContent = message;
    document.getElementById('listenError').hidden = false;
    setControlsEnabled(false);
  }

  // ---- Progress saving (save-audio-progress.php rules) -------------

  // opts: {force, finished}. Saves at most every 10s unless forced
  // (pause / seek / restart / pagehide / mark finished).
  function saveProgress(opts) {
    opts = opts || {};
    if (!book || !FMR.sb) return;
    var duration = isFinite(audio.duration) && audio.duration > 0
      ? Math.floor(audio.duration)
      : (Number(book.duration_seconds) || 0);
    if (!duration && !opts.finished) return;

    var now = Date.now();
    if (!opts.force && now - lastSaved < 10000) return;
    lastSaved = now;

    var position = opts.finished && duration
      ? duration
      : Math.max(0, Math.floor(audio.currentTime || 0));
    var percent = duration > 0 ? Math.min(100, position / duration * 100) : 0;

    var patch = {
      progress_seconds: position,
      duration_seconds: duration || Number(book.duration_seconds) || 0,
      progress_percent: percent,
      last_read_at: new Date().toISOString(),
    };

    if (opts.finished || percent >= 98) {
      patch.reading_status = 'read';
      patch.finished_at = book.finished_at || new Date().toISOString();
      patch.progress_percent = 100;
      if (duration) patch.progress_seconds = duration;
    } else if (position > 5 && FMR.uploadStatus(book) === 'want_to_read') {
      patch.reading_status = 'currently_reading';
    }
    // Preserve a legacy favorite into the is_favorite flag.
    if (patch.reading_status && book.reading_status === 'favorites') {
      patch.is_favorite = true;
    }

    // Keep the local row in step so later saves use the new status
    // (e.g. finished_at is only stamped once, as in the PHP version).
    Object.keys(patch).forEach(function (key) { book[key] = patch[key]; });

    if (saveInFlight && !opts.force) return;
    saveInFlight = true;
    FMR.sb.from('user_library_books').update(patch).eq('id', book.id)
      .then(function (res) {
        if (res.error && patch.is_favorite) {
          var retry = Object.assign({}, patch);
          delete retry.is_favorite;
          return FMR.sb.from('user_library_books').update(retry).eq('id', book.id);
        }
        return res;
      })
      .then(function (res) {
        saveInFlight = false;
        if (res && res.error && window.console) console.error(res.error);
      }, function (error) {
        saveInFlight = false;
        if (window.console) console.error(error);
      });
  }

  // Starting playback moves Want to Read -> Currently Reading right
  // away, without waiting for the first 10-second progress save.
  function markStarted() {
    if (!book || FMR.uploadStatus(book) !== 'want_to_read') return;
    var patch = {
      reading_status: 'currently_reading',
      last_read_at: new Date().toISOString(),
    };
    if (book.reading_status === 'favorites') patch.is_favorite = true;
    book.reading_status = 'currently_reading';
    FMR.sb.from('user_library_books')
      .update(patch)
      .eq('id', book.id)
      .then(function () {}, function () { /* next progress save retries */ });
  }

  // ---- Player wiring -------------------------------------------------

  function wirePlayer() {
    audio.addEventListener('loadedmetadata', function () {
      durationTimeEl.textContent = formatTime(audio.duration);
      var resumeAt = Number(book.progress_seconds) || 0;
      if (resumeAt > 0 && resumeAt < audio.duration - 5) {
        audio.currentTime = resumeAt;
        currentTimeEl.textContent = formatTime(resumeAt);
        seekBar.value = Math.round(resumeAt / audio.duration * 1000);
        statusEl.textContent = 'Resumed at ' + formatTime(resumeAt)
          + ' of ' + formatTime(audio.duration);
      } else {
        statusEl.textContent = 'Ready to play';
      }
    });

    audio.addEventListener('timeupdate', function () {
      if (!seeking && audio.duration) {
        seekBar.value = Math.round(audio.currentTime / audio.duration * 1000);
      }
      currentTimeEl.textContent = formatTime(audio.currentTime);
      if (!audio.paused) saveProgress();
    });

    audio.addEventListener('play', function () {
      playBtn.innerHTML = '<i class="fas fa-pause"></i>';
      playBtn.title = 'Pause';
      playBtn.setAttribute('aria-label', 'Pause');
      statusEl.textContent = 'Playing';
      finishedSaved = false;
      markStarted();
      if ('mediaSession' in navigator) {
        var metadata = {
          title: book.title,
          artist: book.author || 'FindMyRead audiobook',
          album: 'FindMyRead',
        };
        if (coverUrl) metadata.artwork = [{ src: coverUrl }];
        try {
          navigator.mediaSession.metadata = new window.MediaMetadata(metadata);
        } catch (e) { /* artwork rejected: metadata is best-effort */ }
      }
    });

    audio.addEventListener('pause', function () {
      playBtn.innerHTML = '<i class="fas fa-play"></i>';
      playBtn.title = 'Play';
      playBtn.setAttribute('aria-label', 'Play');
      if (!audio.ended) {
        statusEl.textContent = 'Paused at ' + formatTime(audio.currentTime);
      }
      saveProgress({ force: true });
    });

    audio.addEventListener('ended', function () {
      statusEl.textContent = 'Finished — nice listening!';
      if (!finishedSaved) {
        finishedSaved = true;
        saveProgress({ force: true, finished: true });
      }
    });

    audio.addEventListener('error', function () {
      statusEl.textContent = 'Could not play this file. It may be damaged, '
        + 'or this browser cannot decode it.';
    });

    playBtn.addEventListener('click', function () {
      if (audio.paused) {
        var promise = audio.play();
        if (promise && promise.catch) {
          promise.catch(function () {
            statusEl.textContent = 'Playback was blocked. Press play again.';
          });
        }
      } else {
        audio.pause();
      }
    });

    document.getElementById('backBtn').addEventListener('click', function () {
      audio.currentTime = Math.max(0, audio.currentTime - 30);
    });
    document.getElementById('forwardBtn').addEventListener('click', function () {
      if (audio.duration) {
        audio.currentTime = Math.min(audio.duration, audio.currentTime + 30);
      }
    });
    document.getElementById('restartBtn').addEventListener('click', function () {
      audio.currentTime = 0;
      statusEl.textContent = 'Restarted from the beginning';
      saveProgress({ force: true });
    });
    document.getElementById('finishBtn').addEventListener('click', function () {
      if (audio.duration) audio.currentTime = audio.duration;
      audio.pause();
      statusEl.textContent = 'Marked finished';
      finishedSaved = true;
      saveProgress({ force: true, finished: true });
    });

    seekBar.addEventListener('input', function () {
      seeking = true;
      if (audio.duration) {
        currentTimeEl.textContent = formatTime(seekBar.value / 1000 * audio.duration);
      }
    });
    seekBar.addEventListener('change', function () {
      if (audio.duration) {
        audio.currentTime = seekBar.value / 1000 * audio.duration;
        saveProgress({ force: true });
      }
      seeking = false;
    });

    speedSelect.addEventListener('change', function () {
      audio.playbackRate = parseFloat(speedSelect.value);
    });

    sleepSelect.addEventListener('change', function () {
      clearTimeout(sleepTimer);
      var minutes = parseInt(sleepSelect.value, 10);
      if (minutes > 0) {
        statusEl.textContent = 'Sleep timer: pausing in ' + minutes + ' minutes';
        sleepTimer = setTimeout(function () {
          audio.pause();
          statusEl.textContent = 'Sleep timer paused playback';
          sleepSelect.value = '0';
        }, minutes * 60000);
      } else {
        statusEl.textContent = audio.paused ? 'Paused' : 'Playing';
      }
    });

    document.addEventListener('keydown', function (event) {
      var tag = event.target && event.target.tagName;
      // BUTTON included so Space on a focused control does not toggle
      // twice (native button activation + this handler).
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      if (event.code === 'Space') {
        event.preventDefault();
        playBtn.click();
      } else if (event.key === 'ArrowLeft') {
        audio.currentTime = Math.max(0, audio.currentTime - 30);
      } else if (event.key === 'ArrowRight' && audio.duration) {
        audio.currentTime = Math.min(audio.duration, audio.currentTime + 30);
      }
    });

    if ('mediaSession' in navigator && navigator.mediaSession.setActionHandler) {
      var handlers = {
        play: function () { audio.play(); },
        pause: function () { audio.pause(); },
        seekbackward: function () {
          audio.currentTime = Math.max(0, audio.currentTime - 30);
        },
        seekforward: function () {
          if (audio.duration) {
            audio.currentTime = Math.min(audio.duration, audio.currentTime + 30);
          }
        },
        seekto: function (details) {
          if (details && typeof details.seekTime === 'number') {
            audio.currentTime = details.seekTime;
          }
        },
      };
      Object.keys(handlers).forEach(function (action) {
        try { navigator.mediaSession.setActionHandler(action, handlers[action]); }
        catch (e) { /* action not supported by this browser */ }
      });
    }

    // Save on the way out. Supabase requests cannot use keepalive, so
    // also save when the tab is hidden — that request usually lands.
    window.addEventListener('pagehide', function () {
      saveProgress({ force: true });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') saveProgress({ force: true });
    });
  }

  // ---- Page setup ------------------------------------------------------

  function paintBook(genreName, downloadUrl) {
    document.title = book.title + ' - FindMyRead Audiobook';
    document.getElementById('readerTitle').textContent = book.title;
    document.getElementById('listenTitle').textContent = book.title;
    if (book.author) {
      var authorEl = document.getElementById('readerAuthor');
      authorEl.textContent = 'by ' + book.author;
      authorEl.hidden = false;
    }
    var badge = document.getElementById('formatBadge');
    badge.textContent = String(book.file_type || '').toUpperCase();
    badge.hidden = false;
    if (downloadUrl) {
      var link = document.getElementById('downloadLink');
      link.href = downloadUrl;
      link.download = book.title + '.' + String(book.file_type || '').toLowerCase();
      link.hidden = false;
    }

    var meta = [book.author || 'Unknown author'];
    if (genreName) meta.push(genreName);
    if (book.file_size) meta.push(formatFileSize(book.file_size));
    document.getElementById('listenMeta').textContent = meta.join(' · ');

    // Cover placeholder (headphones + title/author), swapped for the
    // uploaded cover image when one loads — as in listen.php.
    var cover = document.getElementById('listenCover');
    cover.innerHTML =
      '<i class="fas fa-headphones"></i>' +
      '<span class="listen-cover-title">' + FMR.esc(String(book.title).toUpperCase()) + '</span>' +
      (book.author
        ? '<span class="listen-cover-author">'
          + FMR.esc(String(book.author).toUpperCase()) + '</span>'
        : '');
    if (coverUrl) {
      var img = new Image();
      img.className = 'listen-cover-img';
      img.alt = 'Cover of ' + book.title;
      img.onload = function () {
        cover.innerHTML = '';
        cover.appendChild(img);
      };
      img.src = coverUrl; // on error the placeholder simply stays
    }

    statusEl.textContent = (Number(book.progress_seconds) || 0) > 0
      ? 'Resuming where you left off'
      : 'Ready to play';
  }

  async function main() {
    document.getElementById('listenRetry').addEventListener('click', function () {
      window.location.reload();
    });

    if (!FMR || !FMR.sb) {
      showError('Supabase is not connected yet. Finish the setup in app/js/config.js, then reload.');
      return;
    }
    var user = await FMR.requireAuth();
    if (!user) return; // requireAuth is redirecting to login.html

    var id = FMR.qs('id');
    if (!id) {
      showError('No audiobook was specified. Open one from My Library.');
      return;
    }

    // Row Level Security limits this to the signed-in user's own books.
    var result = await FMR.sb.from('user_library_books').select('*')
      .eq('id', id).maybeSingle();
    if (result.error) throw new Error(result.error.message);
    book = result.data;
    if (!book) {
      showError('That audiobook is not in your library.');
      return;
    }

    var fileType = String(book.file_type || '').toLowerCase();
    if (AUDIO_TYPES.indexOf(fileType) === -1) {
      window.location.href = 'reader.html?id=' + encodeURIComponent(book.id);
      return;
    }
    if (!book.storage_path) {
      showError('This audiobook has no uploaded file attached.');
      return;
    }

    // Opening the book counts as listening to it (as in listen.php).
    FMR.sb.from('user_library_books')
      .update({ last_read_at: new Date().toISOString() })
      .eq('id', book.id)
      .then(function () {}, function () { /* non-fatal */ });

    var signedUrl = await FMR.signedUrl('library-files', book.storage_path, SIGNED_URL_SECONDS);
    if (!signedUrl) {
      showError('Could not create a streaming link for this audiobook. Try again in a moment.');
      return;
    }
    coverUrl = await FMR.uploadCoverUrl(book);

    var genreName = null;
    if (book.genre_id) {
      var genres = await FMR.genres();
      var match = genres.filter(function (g) { return String(g.id) === String(book.genre_id); })[0];
      if (match) genreName = match.name;
    }

    paintBook(genreName, signedUrl);
    wirePlayer();
    audio.src = signedUrl;
    audio.playbackRate = parseFloat(speedSelect.value) || 1;
    setControlsEnabled(true);
  }

  main().catch(function (error) {
    if (window.console) console.error(error);
    showError((error && error.message) || 'Something went wrong while loading this audiobook.');
  });
})();
