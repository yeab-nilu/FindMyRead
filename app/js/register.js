// FindMyRead registration page (static port of register on
// Supabase Auth; favorite-genre checkboxes are new per the
// migration spec and land in reading_preferences).
(function () {
  'use strict';

  FMR.renderChrome('register.html');
  FMR.user().then(function (u) {
    if (u) window.location.replace('dashboard.html');
  });

  var form = document.getElementById('registerForm');
  var submitEl = document.getElementById('registerSubmit');
  var alertEl = document.getElementById('registerAlert');
  var genresEl = document.getElementById('favoriteGenres');

  function field(id) { return document.getElementById(id).value.trim(); }

  function showAlert(message, type) {
    alertEl.innerHTML = '<div class="alert alert-' + (type || 'error') + '">' +
      '<i class="fas fa-' + (type === 'success' ? 'check-circle' : 'exclamation-circle') +
      '"></i> ' + FMR.esc(message) + '</div>';
    alertEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function setBusy(busy) {
    submitEl.disabled = busy;
    submitEl.innerHTML = busy
      ? '<i class="fas fa-spinner fa-spin"></i> Creating account…'
      : '<i class="fas fa-user-plus"></i> Create Account';
  }

  function loadGenres() {
    if (!FMR.configured || !FMR.sb) {
      genresEl.innerHTML = '<p class="text-secondary text-sm">' +
        'Genres will load once Supabase is connected — you can still create your account later.</p>';
      return;
    }
    FMR.genres().then(function (genres) {
      if (!genres.length) {
        genresEl.innerHTML = '<p class="text-secondary text-sm">No genres available yet.</p>';
        return;
      }
      genresEl.innerHTML = genres.map(function (genre) {
        return '<label class="genre-check">' +
          '<input type="checkbox" name="favorite_genres" value="' + FMR.esc(genre.name) + '">' +
          '<span class="genre-dot" style="background: ' +
            FMR.esc(genre.color || '#f97316') + ';"></span>' +
          FMR.esc(genre.name) + '</label>';
      }).join('');
    }).catch(function () {
      genresEl.innerHTML = '<p class="text-secondary text-sm">Could not load genres.</p>';
    });
  }

  loadGenres();

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    alertEl.innerHTML = '';

    var firstName = field('first_name');
    var lastName = field('last_name');
    var username = field('username');
    var email = field('email');
    var password = document.getElementById('password').value;
    var confirm = document.getElementById('confirm_password').value;
    var favoriteGenres = Array.prototype.map.call(
      form.querySelectorAll('input[name="favorite_genres"]:checked'),
      function (box) { return box.value; });

    if (!username || !email || !password || !confirm) {
      showAlert('Please fill in all required fields.');
      return;
    }
    if (password !== confirm) {
      showAlert('Passwords do not match.');
      return;
    }
    if (password.length < 6) {
      showAlert('Password must be at least 6 characters long.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAlert('Please enter a valid email address.');
      return;
    }
    if (!FMR.configured || !FMR.sb) {
      showAlert('Supabase is not connected yet, so sign-up is unavailable. ' +
        'Follow the setup steps above, then reload this page.');
      return;
    }

    var readingPreferences = {
      favorite_genres: favoriteGenres,
      reading_goal: 12,
      preferred_language: 'English',
    };

    setBusy(true);

    // Best-effort username uniqueness check (the profiles table /
    // trigger is the real guard; RLS may hide other rows, in which
    // case this simply finds nothing and sign-up proceeds).
    FMR.sb.from('profiles').select('id').eq('username', username).maybeSingle()
      .then(function (res) {
        if (res.data) throw new Error('That username is already taken. Please choose another.');
        return FMR.sb.auth.signUp({
          email: email,
          password: password,
          options: {
            data: {
              username: username,
              first_name: firstName || null,
              last_name: lastName || null,
              reading_preferences: readingPreferences,
            },
            emailRedirectTo: window.location.origin +
              window.location.pathname.replace(/[^/]*$/, 'login.html'),
          },
        });
      })
      .then(function (res) {
        if (res.error) throw res.error;
        var user = res.data && res.data.user;
        var session = res.data && res.data.session;
        if (!user) throw new Error('Failed to create account. Please try again.');

        if (!session) {
          // Email confirmation is on: no session until the link in
          // the inbox is clicked. The profile row is created from
          // user metadata on first sign-in (FMR.profile / trigger).
          setBusy(false);
          showAlert('Account created! Check your inbox to confirm your email, ' +
            'then sign in.', 'success');
          FMR.toast('Check your inbox to confirm your email.', 'success');
          setTimeout(function () { window.location.href = 'login.html'; }, 2500);
          return null;
        }

        // Signed in straight away: make sure the profile row exists
        // (ignore conflict if a database trigger already made it).
        return FMR.sb.from('profiles').upsert({
          id: user.id,
          username: username,
          first_name: firstName || null,
          last_name: lastName || null,
          reading_preferences: readingPreferences,
        }, { onConflict: 'id', ignoreDuplicates: true })
          .then(function (ins) {
            if (ins.error && window.console) console.error(ins.error);
            FMR.toast('Account created successfully! Welcome to FindMyRead!', 'success');
            window.location.href = 'dashboard.html';
          });
      })
      .catch(function (err) {
        setBusy(false);
        var message = (err && err.message) || 'Failed to create account. Please try again.';
        if (/already registered|already exists/i.test(message)) {
          message = 'An account with that email already exists. Try signing in instead.';
        }
        showAlert(message);
        FMR.toast(message, 'error');
      });
  });
})();
