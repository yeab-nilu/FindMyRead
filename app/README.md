# FindMyRead (Supabase version) — Setup Guide

This is the new version of FindMyRead. It no longer needs PHP, MySQL, or XAMPP.

- The pages in this `app/` folder are plain HTML, CSS, and JavaScript.
- All the data (users, books, reading lists, reviews, your uploaded books and
  audiobooks) lives in **Supabase**, a free online database service.

You only have to do the setup below **once**. It takes about 10 minutes.
Follow the steps in order.

---

## Step 1 — Create a free Supabase project

1. Go to <https://supabase.com> and sign up (you can sign in with GitHub).
2. Click **New project**.
3. Give it a name, for example `findmyread`.
4. Choose a database password and save it somewhere safe. (You probably won't
   need it again for this app, but don't lose it.)
5. Pick the region closest to you, then click **Create new project**.
6. Wait a minute or two while Supabase sets the project up.

## Step 2 — Create the database tables

1. In your Supabase project, click **SQL Editor** in the left sidebar.
2. Click **New query**.
3. Open the file `supabase/schema.sql` from this project (it's in the
   `supabase` folder, one level above this `app` folder), copy **all** of it,
   and paste it into the SQL Editor.
4. Click **Run**.

You should see a "Success" message. This one file creates everything:
all the tables, the security rules, the file-storage buckets for your
uploads, and starter data (15 genres and 30 popular books).

> It's safe to run `schema.sql` again later — it won't delete or duplicate
> your data.

## Step 3 — Connect the app to your Supabase project

1. In Supabase, go to **Settings → API** (in newer dashboards this may be
   under **Project Settings → API**, or **Connect**).
2. Copy two things:
   - **Project URL** — looks like `https://abcdefgh.supabase.co`
   - **anon public** key — a very long key labelled `anon` / `public`
3. Open the file `app/js/config.js` in a text editor (for example VS Code).
4. Paste your two values in place of the placeholders:

   ```js
   window.FMR_CONFIG = {
     SUPABASE_URL: 'https://abcdefgh.supabase.co',   // your Project URL
     SUPABASE_ANON_KEY: 'eyJhbGciOi...',              // your anon public key
   };
   ```

5. Save the file.

> **Is it safe to put the anon key in the code?** Yes. The anon key is
> designed to be used in browser apps. Your data is protected by Row Level
> Security rules (created by `schema.sql`), which make sure each user can
> only see and change their own library, lists, and reviews.
> **Never** put the `service_role` key in this file — that one is secret and
> bypasses all security.

## Step 4 — Run the app

The pages must be served by a small local web server. **Don't** just
double-click the HTML files (opening them as `file://...` won't work
properly — logins and book files will break).

Pick whichever of these you like:

**Option A — VS Code Live Server (easiest if you use VS Code)**

1. Install the **Live Server** extension in VS Code.
2. Open this project folder in VS Code.
3. Right-click `app/index.html` and choose **Open with Live Server**.

**Option B — Node.js**

```bash
npx serve app
```

Then open the address it prints (usually <http://localhost:3000>).

**Option C — Python**

```bash
cd app
python -m http.server 8000
```

Then open <http://localhost:8000> in your browser.
(On some computers the command is `python3` instead of `python`.)

## Step 5 — Create your account

1. On the site, go to **Register** and create an account with your email
   and a password.
2. **Tip for local testing:** by default Supabase emails you a confirmation
   link, and you can't log in until you click it. If the email is slow (or
   you just want to skip this while developing), go to your Supabase
   project → **Authentication → Providers → Email** and turn **off**
   "Confirm email", then register again. Otherwise, just confirm via the
   link in your inbox (check spam too).
3. Log in with your new account.

## Step 6 — Fill the catalogue with books (50+ per genre)

The starter data only has 30 books. To fill every genre with 50+ popular,
well-liked books (with real covers):

1. While logged in, open the **Import More Books** page (`import.html`) —
   or go directly to `import.html` in your browser while the site is running.
2. Click the import button and let it run. It pulls popular books from
   Open Library, so it needs an internet connection and may take a few
   minutes. Don't close the tab while it's working.
3. When it finishes, browse the **Books** / **Genres** pages — each genre
   should now have 50+ books.

Running the importer again is safe; it skips books that are already there.

## Step 7 — Upload your own books and audiobooks

1. Go to **My Library**.
2. Upload a **PDF** or **EPUB** book and open it to read it right in the site.
3. Upload an **MP3** or **M4B** audiobook and play it in the site — your
   listening position is remembered.
4. You can set each upload's genre and status (Want to Read / Currently
   Reading / Finished / Favorites), and change its cover image.

Your uploads are private: only your account can see or open them.

---

## Good to know

- **Your old MySQL data does not move automatically.** Accounts, reading
  lists, and reviews from the PHP/MySQL version stay in the old database.
  This version starts fresh: register a new account, run the importer
  (Step 6), and re-upload your library files. (The old PHP version still
  works as before — nothing here changes it.)
- **Free-tier storage limits:** Supabase's free plan includes 1 GB of file
  storage. PDFs and EPUBs are small, but audiobooks are big (an M4B can be
  several hundred MB), so a few audiobooks can fill the free space. If an
  upload fails, check **Storage** in your Supabase dashboard to see how much
  space you've used. Deleting uploads you no longer need frees space.
- **The anon key is safe in the browser** (see Step 3) because Row Level
  Security protects the data. Keep the `service_role` key secret.
- **Paused projects:** on the free plan, Supabase pauses a project after
  about a week of no use. If the site suddenly can't load books, open your
  Supabase dashboard and click **Restore project**, wait a minute, and
  refresh the site.
- **Something not loading?** First check that you pasted the Project URL and
  anon key correctly into `app/js/config.js` (no extra spaces or quotes),
  that you ran `supabase/schema.sql` without errors, and that you're opening
  the site through a local server (Step 4), not as a `file://` page.

## Pages in this app

| Page | What it's for |
| --- | --- |
| `index.html` | Home page |
| `login.html` | Log in |
| `register.html` | Create an account |
| `dashboard.html` | Your dashboard after logging in |
| `books.html` | Browse the book catalogue |
| `book-details.html` | One book: details, reviews, add to your lists |
| `genres.html` | Browse by genre |
| `search.html` | Search books |
| `reading-lists.html` | Your Want to Read / Currently Reading / Read / Favorites lists |
| `recommendations.html` | Books recommended for you |
| `my-library.html` | Your uploaded PDF/EPUB books and MP3/M4B audiobooks |
| `reader.html` | Read an uploaded book in the site |
| `listen.html` | Listen to an uploaded audiobook |
| `analytics.html` | Your reading stats and goals |
| `profile.html` | Your profile and reading preferences |
| `import.html` | Import More Books — fill the catalogue to 50+ books per genre |
| `about.html` | About FindMyRead |
| `contact.html` | Contact page |
| `privacy.html` | Privacy policy |
| `terms.html` | Terms of service |
