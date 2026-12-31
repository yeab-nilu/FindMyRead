// Profile page: view/edit account details, favorite genres and reading
// goals (profiles table), stats summary, optional password change.
// Extends profile.php, which was read-only.
(function () {
  'use strict';
  var esc = FMR.esc;
  var currentUser = null;
  var profile = null;
  var area = document.getElementById('profileArea');

  FMRLibraryShell.render('profile');

  function fmtDate(value) {
    if (!value) return '—';
    var d = new Date(value);
    return isNaN(d) ? '—' : d.toLocaleDateString(undefined,
      { year: 'numeric', month: 'long', day: 'numeric' });
  }

  async function countRows(table, filters) {
    // book_id exists on lists/reviews, id on uploads — either counts fine.
    var column = table === 'user_library_books' ? 'id' : 'book_id';
    var query = FMR.sb.from(table).select(column, { count: 'exact', head: true })
      .eq('user_id', currentUser.id);
    Object.keys(filters || {}).forEach(function (key) {
      query = query.eq(key, filters[key]);
    });
    var res = await query;
    if (res.error) throw res.error;
    return res.count || 0;
  }

  async function load() {
    profile = await FMR.profile(currentUser);
    if (!profile) throw new Error('Could not load your profile.');
    var prefs = profile.reading_preferences || {};
    var favoriteGenres = prefs.favorite_genres || [];
    var favoriteAuthors = prefs.favorite_authors || [];
    var genres = await FMR.genres();

    var stats = await Promise.all([
      countRows('user_reading_lists', { list_type: 'read' }),
      countRows('user_reading_lists', { list_type: 'currently_reading' }),
      countRows('user_reading_lists', { list_type: 'want_to_read' }),
      countRows('user_reading_lists', { list_type: 'favorites' }),
      countRows('user_library_books', {}),
      countRows('reviews', {}),
    ]);

    var genreChecks = genres.map(function (g) {
      var checked = favoriteGenres.indexOf(g.name) !== -1 ? ' checked' : '';
      return '<label><input type="checkbox" name="favorite_genres" value="'
        + esc(g.name) + '"' + checked + '> ' + esc(g.name) + '</label>';
    }).join('');

    function statCard(number, label) {
      return '<div class="stat-card"><div class="stat-number">' + number + '</div>' +
        '<div class="stat-label">' + esc(label) + '</div></div>';
    }

    area.innerHTML =
      '<div class="stats-grid">' +
        statCard(stats[0], 'Finished') +
        statCard(stats[1], 'Currently Reading') +
        statCard(stats[2], 'Want to Read') +
        statCard(stats[3], 'Favorites') +
        statCard(stats[4], 'Uploaded Books') +
        statCard(stats[5], 'Reviews') +
      '</div>' +
      '<form id="profileForm"><div class="grid grid-2">' +
        '<div class="card"><div class="card-header"><h3>Your Profile</h3></div>' +
        '<div class="card-body">' +
          '<p><strong>Email:</strong> ' + esc(currentUser.email || '—') + '</p>' +
          '<p><strong>Joined:</strong> ' + esc(fmtDate(currentUser.created_at)) + '</p>' +
          '<div class="form-group"><label for="username" class="form-label">Username</label>' +
          '<input type="text" id="username" class="form-input" required maxlength="50" value="' +
          esc(profile.username || '') + '"></div>' +
          '<div class="grid grid-2 gap-4">' +
            '<div class="form-group"><label for="first_name" class="form-label">First Name</label>' +
            '<input type="text" id="first_name" class="form-input" maxlength="50" value="' +
            esc(profile.first_name || '') + '"></div>' +
            '<div class="form-group"><label for="last_name" class="form-label">Last Name</label>' +
            '<input type="text" id="last_name" class="form-input" maxlength="50" value="' +
            esc(profile.last_name || '') + '"></div>' +
          '</div>' +
          '<div class="form-group"><label for="bio" class="form-label">Bio</label>' +
          '<textarea id="bio" class="form-textarea" rows="4" maxlength="1000" ' +
          'placeholder="Tell other readers about yourself…">' + esc(profile.bio || '') +
          '</textarea></div>' +
          '<div class="form-group"><label for="new_password" class="form-label">' +
          'New Password <span class="text-secondary">(leave blank to keep current)</span></label>' +
          '<input type="password" id="new_password" class="form-input" ' +
          'autocomplete="new-password" minlength="6"></div>' +
        '</div></div>' +
        '<div class="card"><div class="card-header"><h3>Reading Preferences</h3></div>' +
        '<div class="card-body">' +
          '<div class="form-group"><span class="form-label">Favorite Genres</span>' +
          '<div class="genre-checks">' + (genreChecks ||
            '<p class="text-secondary">No genres found yet.</p>') + '</div></div>' +
          '<div class="form-group"><label for="favorite_authors" class="form-label">' +
          'Favorite Authors <span class="text-secondary">(comma separated)</span></label>' +
          '<input type="text" id="favorite_authors" class="form-input" value="' +
          esc(favoriteAuthors.join(', ')) + '" placeholder="e.g. Agatha Christie, J.R.R. Tolkien"></div>' +
          '<div class="grid grid-2 gap-4">' +
            '<div class="form-group"><label for="monthly_goal" class="form-label">Monthly Goal</label>' +
            '<input type="number" id="monthly_goal" class="form-input" min="1" max="100" value="' +
            esc(profile.monthly_goal == null ? 12 : profile.monthly_goal) + '"></div>' +
            '<div class="form-group"><label for="yearly_goal" class="form-label">Yearly Goal</label>' +
            '<input type="number" id="yearly_goal" class="form-input" min="1" max="500" value="' +
            esc(profile.yearly_goal == null ? 50 : profile.yearly_goal) + '"></div>' +
          '</div>' +
          '<p class="text-secondary">Favorite genres feed your recommendations, ' +
          'so keep them up to date.</p>' +
        '</div></div>' +
      '</div>' +
      '<div class="form-group mt-4"><button type="submit" class="btn btn-primary" id="saveBtn">' +
      '<i class="fas fa-save"></i> Save Profile</button></div></form>';

    document.getElementById('profileForm').addEventListener('submit', save);
  }

  async function save(e) {
    e.preventDefault();
    var username = document.getElementById('username').value.trim();
    if (!username) { FMR.toast('Username is required.', 'error'); return; }
    var monthly = parseInt(document.getElementById('monthly_goal').value, 10);
    var yearly = parseInt(document.getElementById('yearly_goal').value, 10);
    if (!(monthly >= 1 && monthly <= 100) || !(yearly >= 1 && yearly <= 500)) {
      FMR.toast('Monthly goal must be 1–100 and yearly goal 1–500.', 'error');
      return;
    }
    var password = document.getElementById('new_password').value;
    if (password && password.length < 6) {
      FMR.toast('Password must be at least 6 characters.', 'error');
      return;
    }

    var checked = Array.prototype.slice.call(
      document.querySelectorAll('input[name="favorite_genres"]:checked'));
    // Preserve any other preference keys already stored.
    var prefs = Object.assign({}, profile.reading_preferences || {}, {
      favorite_genres: checked.map(function (input) { return input.value; }),
      favorite_authors: document.getElementById('favorite_authors').value
        .split(',').map(function (s) { return s.trim(); }).filter(Boolean),
    });

    var btn = document.getElementById('saveBtn');
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving…';
    try {
      var res = await FMR.sb.from('profiles').update({
        username: username,
        first_name: document.getElementById('first_name').value.trim() || null,
        last_name: document.getElementById('last_name').value.trim() || null,
        bio: document.getElementById('bio').value.trim() || null,
        reading_preferences: prefs,
        monthly_goal: monthly,
        yearly_goal: yearly,
      }).eq('id', currentUser.id);
      if (res.error) throw res.error;

      if (password) {
        var pwRes = await FMR.sb.auth.updateUser({ password: password });
        if (pwRes.error) throw pwRes.error;
        document.getElementById('new_password').value = '';
        FMR.toast('Profile and password updated.', 'success');
      } else {
        FMR.toast('Profile saved.', 'success');
      }
      await load();
    } catch (err) {
      FMR.fail(err, 'Could not save your profile.');
    } finally {
      var saveBtn = document.getElementById('saveBtn');
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<i class="fas fa-save"></i> Save Profile';
      }
    }
  }

  FMR.requireAuth().then(function (u) {
    if (!u) return;
    currentUser = u;
    load().catch(function (err) {
      FMR.fail(err, 'Could not load your profile.');
      area.innerHTML = '<div class="fmr-empty">Could not load your profile.</div>';
    });
  });
})();
