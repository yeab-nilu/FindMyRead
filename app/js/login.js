// FindMyRead login page (static port of login, email-based
// Supabase Auth instead of username/password_hash).
(function () {
  'use strict';

  FMR.renderChrome('login.html');

  var form = document.getElementById('loginForm');
  var emailEl = document.getElementById('email');
  var passwordEl = document.getElementById('password');
  var submitEl = document.getElementById('loginSubmit');
  var alertEl = document.getElementById('loginAlert');
  var forgotEl = document.getElementById('forgotPassword');

  // Only allow same-app relative destinations for ?next= so the
  // parameter can't be used as an open redirect.
  function nextUrl() {
    var next = FMR.qs('next') || '';
    if (/^[a-z0-9][a-z0-9-]*\.html(\?[^\s]*)?$/i.test(next)) return next;
    return 'dashboard.html';
  }

  function showAlert(message, type) {
    alertEl.innerHTML = '<div class="alert alert-' + (type || 'error') + '">' +
      '<i class="fas fa-' + (type === 'success' ? 'check-circle' : 'exclamation-circle') +
      '"></i> ' + FMR.esc(message) + '</div>';
  }

  function setBusy(busy, label) {
    submitEl.disabled = busy;
    submitEl.innerHTML = busy
      ? '<i class="fas fa-spinner fa-spin"></i> ' + label
      : '<i class="fas fa-sign-in-alt"></i> Sign In';
  }

  if (!FMR.configured || !FMR.sb) {
    showAlert('Supabase is not connected yet, so sign-in is unavailable. ' +
      'Follow the setup steps above, then reload this page.');
  } else {
    // Already signed in? Go straight to the destination.
    FMR.user().then(function (u) {
      if (u) window.location.href = nextUrl();
    });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    alertEl.innerHTML = '';
    var email = emailEl.value.trim();
    var password = passwordEl.value;
    if (!email || !password) {
      showAlert('Please fill in all fields.');
      return;
    }
    if (!FMR.configured || !FMR.sb) {
      showAlert('Supabase is not connected yet, so sign-in is unavailable.');
      return;
    }
    setBusy(true, 'Signing in…');
    FMR.sb.auth.signInWithPassword({ email: email, password: password })
      .then(function (res) {
        if (res.error) throw res.error;
        FMR.toast('Welcome back!', 'success');
        window.location.href = nextUrl();
      })
      .catch(function (err) {
        setBusy(false);
        var message = (err && err.message) || 'Invalid email or password.';
        if (/invalid login credentials/i.test(message)) {
          message = 'Invalid email or password.';
        } else if (/email not confirmed/i.test(message)) {
          message = 'Please confirm your email first — check your inbox for the confirmation link.';
        }
        showAlert(message);
        FMR.toast(message, 'error');
      });
  });

  // The PHP version linked a forgot-password page that never
  // existed; send a Supabase reset email instead.
  forgotEl.addEventListener('click', function (e) {
    e.preventDefault();
    alertEl.innerHTML = '';
    var email = emailEl.value.trim();
    if (!email) {
      showAlert('Enter your email above first, then click "Forgot your password?" again.');
      emailEl.focus();
      return;
    }
    if (!FMR.configured || !FMR.sb) {
      showAlert('Supabase is not connected yet, so password reset is unavailable.');
      return;
    }
    var redirectTo = window.location.origin +
      window.location.pathname.replace(/[^/]*$/, 'login.html');
    FMR.sb.auth.resetPasswordForEmail(email, { redirectTo: redirectTo })
      .then(function (res) {
        if (res.error) throw res.error;
        showAlert('If an account exists for that email, a password reset link is on its way.', 'success');
      })
      .catch(function (err) {
        showAlert((err && err.message) || 'Could not send the reset email. Please try again.');
      });
  });
})();
