// FindMyRead book details (static port of book-details):
// details, list toggles for all four lists, change-cover, rate &
// review (upsert), reviews with usernames, similar books.
(function () {
  'use strict';

  // Guests: normal navbar, view-only (reviews readable, no list /
  // favorite / review-write / cover actions). Signed in: sidebar.
  var chromeReady = FMR.applyPublicChrome('books.html', 'all-books');

  // Back to Books: return to the exact books/genre view the reader
  // came from when it is a same-origin books page, else All Books.
  (function () {
    var back = document.getElementById('backToBooks');
    if (!back) return;
    try {
      var ref = document.referrer ? new URL(document.referrer) : null;
      if (ref && ref.origin === window.location.origin &&
          /\/books\.html$/.test(ref.pathname)) {
        back.href = ref.pathname.split('/').pop() + ref.search;
        if (/[?&](view=genres|genre=)/.test(ref.search)) {
          back.innerHTML = '<i class="fas fa-arrow-left"></i> Back to Genres';
        }
      }
    } catch (e) { /* keep books.html */ }
  })();

  var bookId = parseInt(FMR.qs('id'), 10) || 0;
  var detailsEl = document.getElementById('bookDetails');
  var reviewsCard = document.getElementById('reviewsCard');
  var reviewsBody = document.getElementById('reviewsBody');
  var similarCard = document.getElementById('similarCard');
  var similarEl = document.getElementById('similarBooks');
  var reviewFormCard = document.getElementById('reviewFormCard');

  var currentUser = null;
  var currentBook = null;
  var membership = {};   // list_type -> true
  var listBusy = false;
  var myReview = null;
  var selectedRating = 0;

  var LIST_BUTTONS = [
    { type: 'want_to_read', icon: 'fa-plus', add: 'Add to Want to Read',
      inList: 'In Want to Read List', activeClass: 'btn-success' },
    { type: 'currently_reading', icon: 'fa-book-open', add: 'Start Reading',
      inList: 'Currently Reading', activeClass: 'btn-warning' },
    { type: 'read', icon: 'fa-check', add: 'Mark as Finished',
      inList: 'Finished', activeClass: 'btn-success' },
    { type: 'favorites', icon: 'fa-heart', add: 'Favorite',
      inList: 'In Favorites', activeClass: 'btn-danger' },
  ];

  function formatDate(value) {
    if (!value) return '';
    var d = new Date(value);
    return isNaN(d) ? '' : d.toLocaleDateString(undefined,
      { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function showMessage(title, text) {
    detailsEl.innerHTML = FMR.emptyState({
      icon: 'fa-book', title: title, text: text,
      actionLabel: 'Browse all books', actionHref: 'books.html',
      actionIcon: 'fa-magnifying-glass',
    });
    reviewsCard.hidden = true;
    similarCard.hidden = true;
    reviewFormCard.hidden = true;
  }

  function listButtonsHtml(book) {
    if (!currentUser) {
      var next = encodeURIComponent('book-details.html?id=' + book.id);
      return '<p class="text-secondary"><a href="login.html?next=' + next +
        '">Sign in</a> to add this book to your reading lists</p>';
    }
    var status = ['want_to_read', 'currently_reading', 'read'].filter(
      function (t) { return membership[t]; })[0] || null;
    var html = '<p class="details-status-line" id="detailsStatusLine">' +
      (status
        ? 'Your status: <strong>' + FMR.esc(FMR.LIST_LABELS[status]) + '</strong>' +
          (membership.favorites ? ' · <i class="fas fa-heart"></i> Favorite' : '')
        : 'Not in your lists yet — pick a reading status:') + '</p>' +
      '<div class="details-actions" id="listActions" role="group" ' +
      'aria-label="Reading status">';
    LIST_BUTTONS.forEach(function (btn) {
      var inList = !!membership[btn.type];
      html += '<button type="button" class="btn ' +
        (inList ? btn.activeClass + ' is-current-status' : (btn.type === 'want_to_read' ? 'btn-primary' : 'btn-outline')) +
        '" data-toggle-list="' + btn.type + '" aria-pressed="' + inList + '"' +
        (listBusy ? ' disabled' : '') +
        ' title="' + (inList
          ? 'Click to remove from ' + FMR.LIST_LABELS[btn.type]
          : 'Set status: ' + FMR.LIST_LABELS[btn.type]) + '">' +
        '<i class="fas ' + (inList ? 'fa-check' : btn.icon) + '"></i> ' +
        FMR.esc(inList ? btn.inList : btn.add) + '</button>';
    });
    // Cover change only for books in the user's library (any list).
    var inLibrary = Object.keys(membership).some(function (k) {
      return membership[k];
    });
    if (inLibrary) {
      html += '<button type="button" class="btn btn-outline" data-change-cover data-kind="catalog"' +
        ' data-id="' + book.id + '" data-title="' + FMR.esc(book.title) +
        '" data-author="' + FMR.esc(book.author) + '">' +
        '<i class="fas fa-image"></i> Change cover</button>';
    }
    html += '</div>';
    return html;
  }

  function renderBook(book, reviews) {
    currentBook = book;
    document.title = book.title + ' - FindMyRead';

    // Live average from actual reviews when present; otherwise the
    // catalog aggregate from the importer/seed.
    var rating = Number(book.average_rating) || 0;
    var reviewCount = book.total_reviews || 0;
    if (reviews.length) {
      rating = reviews.reduce(function (sum, r) {
        return sum + (Number(r.rating) || 0);
      }, 0) / reviews.length;
      reviewCount = reviews.length;
    }

    var cover = book.cover_image_url
      ? '<img src="' + FMR.esc(book.cover_image_url) + '" alt="' +
        FMR.esc(book.title) + '">'
      : '<i class="fas fa-book" style="font-size: 4rem;"></i>';
    var genreChip = book.genre && book.genre.name
      ? '<div class="mb-3"><span class="details-genre-chip" style="background: ' +
        FMR.esc(book.genre.color || '#f97316') + ';">' +
        FMR.esc(book.genre.name) + '</span></div>'
      : '';

    var detailRows = '<div class="mb-3"><strong>Author:</strong> ' +
      FMR.esc(book.author) + '</div>';
    if (book.publisher) {
      detailRows += '<div class="mb-3"><strong>Publisher:</strong> ' +
        FMR.esc(book.publisher) + '</div>';
    }
    if (book.publication_year) {
      detailRows += '<div class="mb-3"><strong>Publication Year:</strong> ' +
        FMR.esc(book.publication_year) + '</div>';
    }
    if (book.page_count) {
      detailRows += '<div class="mb-3"><strong>Pages:</strong> ' +
        FMR.esc(book.page_count) + '</div>';
    }
    if (book.language) {
      detailRows += '<div class="mb-3"><strong>Language:</strong> ' +
        FMR.esc(book.language) + '</div>';
    }
    if (book.isbn) {
      detailRows += '<div class="mb-3"><strong>ISBN:</strong> ' +
        FMR.esc(book.isbn) + '</div>';
    }
    if (book.genre && book.genre.name) {
      detailRows += '<div class="mb-3"><strong>Genre:</strong> ' +
        FMR.esc(book.genre.name) + '</div>';
    }

    detailsEl.innerHTML =
      '<div class="details-layout">' +
        '<div class="card"><div class="card-body text-center">' +
          '<div class="book-cover details-cover">' + cover + '</div>' +
          '<h1>' + FMR.esc(book.title) + '</h1>' +
          '<p class="text-secondary mb-3">by ' + FMR.esc(book.author) + '</p>' +
          genreChip +
          '<div class="book-rating mb-3">' +
            '<div class="stars" style="font-size: 1.2rem;">' +
              FMR.stars(rating) + '</div>' +
            '<div class="rating-text" style="font-size: 1rem; margin-top: 0.5rem;">' +
              rating.toFixed(1) + ' out of 5 stars</div>' +
            '<div class="text-secondary" style="font-size: 0.9rem;">Based on ' +
              reviewCount + ' reviews</div>' +
          '</div>' +
          '<div id="listActionsWrap">' + listButtonsHtml(book) + '</div>' +
        '</div></div>' +
        '<div class="details-side">' +
          '<div class="card"><div class="card-header"><h3>Book Details</h3></div>' +
            '<div class="card-body">' + detailRows + '</div></div>' +
          '<div class="card"><div class="card-header"><h3>Description</h3></div>' +
            '<div class="card-body"><p>' +
              FMR.esc(book.description || 'No description available for this book.') +
            '</p></div></div>' +
        '</div>' +
      '</div>';
  }

  // Repaint only the status buttons (no full re-render, no scroll
  // jump). The click handler is delegated on detailsEl once, below,
  // so re-rendering the buttons can never lose it.
  function paintListButtons() {
    var wrap = document.getElementById('listActionsWrap');
    if (wrap && currentBook) wrap.innerHTML = listButtonsHtml(currentBook);
  }

  detailsEl.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-toggle-list]');
    if (!btn || listBusy || !currentUser) return;
    e.preventDefault();
    e.stopPropagation();
    var type = btn.getAttribute('data-toggle-list');
    var prevMembership = Object.assign({}, membership);
    var prevSnapshot = {
      favorites: !!membership.favorites,
      status: ['want_to_read', 'currently_reading', 'read'].filter(
        function (t) { return membership[t]; })[0] || null,
    };
    var removing = !!membership[type];
    // Optimistic: update membership + buttons immediately so the
    // click visibly changes the reading status; revert on failure.
    if (removing) {
      delete membership[type];
    } else {
      if (type !== 'favorites') {
        ['want_to_read', 'currently_reading', 'read'].forEach(function (t) {
          delete membership[t];
        });
      }
      membership[type] = true;
    }
    listBusy = true;
    paintListButtons();
    var action = removing
      ? FMR.removeFromList(bookId, type)
      : FMR.addToList(bookId, type, { silent: true });
    Promise.resolve(action).then(function (ok) {
      listBusy = false;
      if (!ok) {
        membership = prevMembership;
        paintListButtons();
        FMR.toast('Your reading status was not changed. Please try again.',
          'error');
        return;
      }
      paintListButtons();
      FMR.toastUndo(removing
        ? 'Removed from ' + (FMR.LIST_LABELS[type] || type) + '.'
        : (prevSnapshot.status && type !== 'favorites'
            ? 'Moved to ' : 'Added to ') +
          (FMR.LIST_LABELS[type] || type) + '.',
        function () {
          return FMR.restoreMembership(bookId, prevSnapshot)
            .then(function () {
              membership = prevMembership;
              paintListButtons();
            });
        });
    }).catch(function (err) {
      listBusy = false;
      membership = prevMembership;
      paintListButtons();
      FMR.fail(err, 'Could not update your reading status.');
    });
  });

  function renderReviews(reviews, profilesById) {
    reviewsCard.hidden = false;
    if (!reviews.length) {
      reviewsBody.innerHTML = '<p class="text-center text-secondary">' +
        (currentUser
          ? 'No reviews yet. Be the first to review this book!'
          : 'No reviews yet.') + '</p>';
      return;
    }
    reviewsBody.innerHTML = '<div class="grid grid-1">' + reviews.map(function (review) {
      var prof = profilesById[review.user_id] || {};
      var name = prof.first_name || prof.username || 'A reader';
      var mine = currentUser && review.user_id === currentUser.id;
      return '<div class="review-card">' +
        '<div class="flex justify-between items-start mb-2">' +
          '<div><h4>' + FMR.esc(name) + (mine ? ' (you)' : '') + '</h4>' +
            '<div class="stars">' + FMR.stars(review.rating) + '</div></div>' +
          '<div class="text-secondary text-sm">' +
            FMR.esc(formatDate(review.created_at)) + '</div>' +
        '</div>' +
        (review.review_text ? '<p>' + FMR.esc(review.review_text) + '</p>' : '') +
        (review.helpful_votes
          ? '<p class="text-sm text-light mt-2"><i class="fas fa-thumbs-up"></i> ' +
            review.helpful_votes + ' found this helpful</p>'
          : '') +
      '</div>';
    }).join('') + '</div>';
  }

  function paintRateStars() {
    var host = document.getElementById('rateStars');
    host.innerHTML = [1, 2, 3, 4, 5].map(function (n) {
      return '<button type="button" data-rate="' + n + '" role="radio" ' +
        'aria-checked="' + (selectedRating === n) + '" ' +
        'aria-label="' + n + ' star' + (n > 1 ? 's' : '') + '" ' +
        'class="' + (n <= selectedRating ? 'filled' : '') + '">' +
        '<i class="' + (n <= selectedRating ? 'fas' : 'far') + ' fa-star"></i></button>';
    }).join('');
  }

  function setupReviewForm() {
    if (!currentUser) {
      reviewFormCard.hidden = true;
      return;
    }
    reviewFormCard.hidden = false;
    document.getElementById('reviewFormHeading').textContent =
      myReview ? 'Your Review' : 'Rate & Review';
    selectedRating = myReview ? Number(myReview.rating) || 0 : 0;
    document.getElementById('reviewText').value =
      myReview ? (myReview.review_text || '') : '';
    document.getElementById('reviewDelete').hidden = !myReview;
    paintRateStars();
  }

  document.getElementById('rateStars').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-rate]');
    if (!btn) return;
    selectedRating = parseInt(btn.getAttribute('data-rate'), 10);
    paintRateStars();
  });

  document.getElementById('reviewForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!currentUser || !FMR.sb) return;
    if (!selectedRating) {
      FMR.toast('Please pick a star rating first.', 'error');
      return;
    }
    var submit = document.getElementById('reviewSubmit');
    submit.disabled = true;
    FMR.sb.from('reviews').upsert({
      user_id: currentUser.id,
      book_id: bookId,
      rating: selectedRating,
      review_text: document.getElementById('reviewText').value.trim() || null,
    }, { onConflict: 'user_id,book_id' })
      .then(function (res) {
        submit.disabled = false;
        if (res.error) { FMR.fail(res.error, 'Could not save your review.'); return; }
        FMR.toast('Review saved. Thanks for sharing!', 'success');
        load();
      })
      .catch(function (err) {
        submit.disabled = false;
        FMR.fail(err, 'Could not save your review.');
      });
  });

  document.getElementById('reviewDelete').addEventListener('click', function () {
    if (!currentUser || !FMR.sb) return;
    FMR.sb.from('reviews').delete()
      .eq('user_id', currentUser.id).eq('book_id', bookId)
      .then(function (res) {
        if (res.error) { FMR.fail(res.error, 'Could not delete your review.'); return; }
        FMR.toast('Your review was deleted.', 'success');
        load();
      })
      .catch(function (err) { FMR.fail(err, 'Could not delete your review.'); });
  });

  function renderSimilar(books) {
    if (!books.length) {
      similarCard.hidden = true;
      return;
    }
    similarCard.hidden = false;
    similarEl.innerHTML = books.map(function (book) {
      return FMR.bookCard(book, { loggedIn: !!currentUser });
    }).join('');
  }

  function load() {
    if (!bookId) {
      showMessage('Book not found',
        'No book was specified. Browse the catalog to find your next read.');
      return;
    }
    if (!FMR.configured || !FMR.sb) {
      showMessage('Book details unavailable',
        'Connect Supabase (see the setup steps above) to see this book.');
      return;
    }

    chromeReady.then(function (u) {
      currentUser = u;
      var bookP = FMR.sb.from('books')
        .select('*, genre:genres(name,color,description)')
        .eq('id', bookId).maybeSingle();
      var reviewsP = FMR.sb.from('reviews').select('*')
        .eq('book_id', bookId)
        .order('created_at', { ascending: false })
        .limit(50);
      var listsP = u
        ? FMR.sb.from('user_reading_lists').select('list_type, added_at')
            .eq('user_id', u.id).eq('book_id', bookId)
            .order('added_at', { ascending: false })
        : Promise.resolve({ data: [] });

      return Promise.all([bookP, reviewsP, listsP]).then(function (results) {
        var book = results[0].data;
        if (results[0].error) throw results[0].error;
        if (!book) {
          showMessage('Book not found',
            'This book is not in the catalog. It may have been removed.');
          return null;
        }
        var reviews = results[1].data || [];
        membership = {};
        // Favorites plus at most one status. Rows are newest-first:
        // keep the favorites row if present and the most recent
        // status row; older legacy status duplicates are ignored.
        (results[2].data || []).forEach(function (row) {
          if (row.list_type === 'favorites') membership.favorites = true;
          else if (!membership._statusSeen) {
            membership[row.list_type] = true;
            membership._statusSeen = true;
          }
        });
        delete membership._statusSeen;
        myReview = u
          ? reviews.filter(function (r) { return r.user_id === u.id; })[0] || null
          : null;

        var similarP = book.genre_id
          ? FMR.sb.from('books')
              .select('*, genre:genres(name,color)')
              .eq('genre_id', book.genre_id)
              .neq('id', bookId)
              .order('average_rating', { ascending: false })
              .order('total_reviews', { ascending: false })
              .limit(4)
              .then(function (res) { return res.data || []; })
              .catch(function () { return []; })
          : Promise.resolve([]);

        var profilesP = reviews.length
          ? FMR.sb.from('profiles').select('id,username,first_name')
              .in('id', reviews.map(function (r) { return r.user_id; }))
              .then(function (res) {
                var byId = {};
                (res.data || []).forEach(function (p) { byId[p.id] = p; });
                return byId;
              })
              .catch(function () { return {}; })
          : Promise.resolve({});

        return Promise.all([
          FMR.applyCoverOverrides([book]),
          similarP.then(function (similar) {
            return FMR.applyCoverOverrides(similar).then(function () {
              return similar;
            });
          }),
          profilesP,
        ]).then(function (done) {
          renderBook(book, reviews);
          setupReviewForm();
          renderReviews(reviews, done[2]);
          renderSimilar(done[1]);
        });
      });
    }).catch(function (err) {
      FMR.fail(err, 'Could not load this book.');
      showMessage('Could not load this book', 'Please try refreshing the page.');
    });
  }

  FMR.bindBookCardActions(similarEl);
  window.addEventListener('fmr:cover-changed', function () { load(); });
  load();
})();
