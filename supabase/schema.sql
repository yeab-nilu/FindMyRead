-- ============================================================
-- FindMyRead — Supabase schema
-- ============================================================
-- HOW TO RUN THIS FILE
--   1. Create a project at https://supabase.com
--   2. In the Supabase dashboard, open "SQL Editor" (left sidebar).
--   3. Click "New query", paste this ENTIRE file, and click "Run".
--   4. Then copy your Project URL + anon key (Settings -> API)
--      into app/js/config.js. See app/README.md for full steps.
--
-- This replaces the old PHP/MySQL database. It creates:
--   * all tables (profiles, genres, books, reading lists, reviews,
--     personal library uploads, custom covers, recommendations)
--   * Row Level Security (RLS) policies on every table
--   * two private Storage buckets: "library-files" and "covers"
--   * a trigger that creates a profile row when a user signs up
--   * seed data: 15 genres and 30 popular books
--
-- It is safe to run more than once ("idempotent-ish"): tables are
-- created only if missing, policies are dropped and recreated, and
-- seed rows are inserted "on conflict do nothing", so re-running it
-- will not duplicate data or delete anything.
-- ============================================================


-- ============================================================
-- 1. TABLES
-- ============================================================

-- One row per registered user. The id is the Supabase Auth user id,
-- so deleting the auth user deletes the profile too.
create table if not exists public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  username            text unique,
  first_name          text,
  last_name           text,
  bio                 text,
  avatar_url          text,
  reading_preferences jsonb not null default '{}'::jsonb,
  monthly_goal        int not null default 5,
  yearly_goal         int not null default 50,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.genres (
  id          bigint generated always as identity primary key,
  name        text unique not null,
  description text,
  color       text default '#6366f1',
  created_at  timestamptz not null default now()
);

-- The shared book catalogue (seeded below, then filled out to
-- 50+ books per genre by the in-app importer, import.html).
create table if not exists public.books (
  id               bigint generated always as identity primary key,
  isbn             text unique,
  title            text not null,
  author           text not null,
  publisher        text,
  publication_year int,
  genre_id         bigint references public.genres (id) on delete set null,
  description      text,
  cover_image_url  text,
  average_rating   numeric(3,2) default 0,
  total_reviews    int default 0,
  page_count       int,
  language         text default 'English',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- A user's shelves for catalogue books.
create table if not exists public.user_reading_lists (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references auth.users (id) on delete cascade,
  book_id   bigint not null references public.books (id) on delete cascade,
  list_type text not null check (list_type in ('want_to_read', 'currently_reading', 'read', 'favorites')),
  added_at  timestamptz not null default now(),
  -- Favorites is independent: a book may be in Favorites AND one
  -- reading status. The partial index below enforces one status.
  unique (user_id, book_id, list_type)
);

-- At most one reading status per user+book (Favorites excluded).
create unique index if not exists user_reading_lists_one_status_idx
  on public.user_reading_lists (user_id, book_id)
  where list_type in ('want_to_read', 'currently_reading', 'read');

create table if not exists public.reviews (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  book_id       bigint not null references public.books (id) on delete cascade,
  rating        int not null check (rating between 1 and 5),
  review_text   text,
  helpful_votes int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, book_id)
);

-- Books/audiobooks the user uploaded themselves (My Library).
-- The actual file lives in the "library-files" Storage bucket at
-- storage_path, e.g. "<user-id>/<timestamp>-my-book.epub".
-- cover_path, when set, points into the "covers" bucket.
create table if not exists public.user_library_books (
  id                bigint generated always as identity primary key,
  user_id           uuid not null references auth.users (id) on delete cascade,
  title             text not null,
  author            text,
  original_filename text,
  storage_path      text not null,
  file_type         text not null check (file_type in ('pdf', 'epub', 'mp3', 'm4b')),
  file_size         bigint not null default 0,
  genre_id          bigint references public.genres (id) on delete set null,
  reading_status    text not null default 'want_to_read'
                      check (reading_status in ('want_to_read', 'currently_reading', 'read', 'favorites')),
  -- Favorite is independent of reading_status. Legacy rows with
  -- reading_status='favorites' read as favorite + want_to_read.
  is_favorite       boolean not null default false,
  finished_at       timestamptz,
  progress_percent  numeric not null default 0,
  -- NYPL reader resume point (Readium locator with stable hrefs:
  -- EPUB zip path / 'pdf', plus savedAt). Null until first read.
  reading_locator   jsonb,
  progress_seconds  int not null default 0,
  duration_seconds  int not null default 0,
  cover_path        text,
  last_read_at      timestamptz,
  added_at          timestamptz not null default now()
);

-- A user's own replacement cover for a catalogue book.
-- cover_path points into the "covers" Storage bucket.
create table if not exists public.user_book_covers (
  user_id    uuid not null references auth.users (id) on delete cascade,
  book_id    bigint not null references public.books (id) on delete cascade,
  cover_path text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, book_id)
);

create table if not exists public.book_recommendations (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  book_id    bigint not null references public.books (id) on delete cascade,
  reason     text,
  algorithm  text default 'hybrid',
  confidence numeric default 0,
  is_viewed  boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, book_id)
);


-- ============================================================
-- 2. INDEXES
-- ============================================================

create index if not exists idx_books_genre_id
  on public.books (genre_id);
create index if not exists idx_books_title
  on public.books (title);
create index if not exists idx_books_rating
  on public.books (average_rating desc, total_reviews desc);

create index if not exists idx_user_reading_lists_user_id
  on public.user_reading_lists (user_id);
create index if not exists idx_user_reading_lists_book_id
  on public.user_reading_lists (book_id);

create index if not exists idx_reviews_user_id
  on public.reviews (user_id);
create index if not exists idx_reviews_book_id
  on public.reviews (book_id);

create index if not exists idx_user_library_books_user_id
  on public.user_library_books (user_id);
create index if not exists idx_user_library_books_genre_id
  on public.user_library_books (genre_id);

create index if not exists idx_user_book_covers_book_id
  on public.user_book_covers (book_id);

create index if not exists idx_book_recommendations_user_id
  on public.book_recommendations (user_id);
create index if not exists idx_book_recommendations_book_id
  on public.book_recommendations (book_id);


-- ============================================================
-- 3. ROW LEVEL SECURITY (RLS)
-- ============================================================
-- RLS is what makes it safe to put the anon key in the browser:
-- even with the key, each user can only touch the rows the
-- policies below allow.
--
--   * genres + books: anyone (even logged out) can read them;
--     logged-in users can add/update them (the book importer).
--   * profiles: logged-in users can view profiles (so review
--     usernames show up); you can only create/edit/delete your own.
--   * user_reading_lists + reviews: logged-in users can read them
--     (needed for collaborative recommendations and review
--     usernames); you can only write your own rows.
--   * user_library_books, user_book_covers, book_recommendations:
--     private — every operation is restricted to your own rows.
-- ============================================================

alter table public.profiles             enable row level security;
alter table public.genres               enable row level security;
alter table public.books                enable row level security;
alter table public.user_reading_lists   enable row level security;
alter table public.reviews              enable row level security;
alter table public.user_library_books   enable row level security;
alter table public.user_book_covers     enable row level security;
alter table public.book_recommendations enable row level security;

-- ---- genres -------------------------------------------------
drop policy if exists "genres_select_all" on public.genres;
-- ---------------------------------------------------------------------
-- Table privileges (REQUIRED alongside RLS policies)
-- RLS policies decide WHICH ROWS a role may touch, but the role also
-- needs table-level GRANTs or PostgREST returns
-- "permission denied for table ..." and every query fails.
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;

grant select on public.genres, public.books to anon, authenticated;
grant insert, update on public.genres, public.books to authenticated;

grant select, insert, update, delete on
  public.profiles,
  public.user_reading_lists,
  public.reviews,
  public.user_library_books,
  public.user_book_covers,
  public.book_recommendations
to authenticated;

grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to anon, authenticated, service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
  grant usage, select on sequences to anon, authenticated, service_role;

create policy "genres_select_all"
  on public.genres for select
  to anon, authenticated
  using (true);

drop policy if exists "genres_insert_authenticated" on public.genres;
create policy "genres_insert_authenticated"
  on public.genres for insert
  to authenticated
  with check (true);

drop policy if exists "genres_update_authenticated" on public.genres;
create policy "genres_update_authenticated"
  on public.genres for update
  to authenticated
  using (true)
  with check (true);

-- ---- books --------------------------------------------------
drop policy if exists "books_select_all" on public.books;
create policy "books_select_all"
  on public.books for select
  to anon, authenticated
  using (true);

drop policy if exists "books_insert_authenticated" on public.books;
create policy "books_insert_authenticated"
  on public.books for insert
  to authenticated
  with check (true);

drop policy if exists "books_update_authenticated" on public.books;
create policy "books_update_authenticated"
  on public.books for update
  to authenticated
  using (true)
  with check (true);

-- ---- profiles -----------------------------------------------
drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete
  to authenticated
  using (auth.uid() = id);

-- ---- user_reading_lists -------------------------------------
drop policy if exists "user_reading_lists_select_authenticated" on public.user_reading_lists;
create policy "user_reading_lists_select_authenticated"
  on public.user_reading_lists for select
  to authenticated
  using (true);

drop policy if exists "user_reading_lists_insert_own" on public.user_reading_lists;
create policy "user_reading_lists_insert_own"
  on public.user_reading_lists for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_reading_lists_update_own" on public.user_reading_lists;
create policy "user_reading_lists_update_own"
  on public.user_reading_lists for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_reading_lists_delete_own" on public.user_reading_lists;
create policy "user_reading_lists_delete_own"
  on public.user_reading_lists for delete
  to authenticated
  using (auth.uid() = user_id);

-- ---- reviews ------------------------------------------------
drop policy if exists "reviews_select_authenticated" on public.reviews;
create policy "reviews_select_authenticated"
  on public.reviews for select
  to authenticated
  using (true);

drop policy if exists "reviews_insert_own" on public.reviews;
create policy "reviews_insert_own"
  on public.reviews for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "reviews_update_own" on public.reviews;
create policy "reviews_update_own"
  on public.reviews for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "reviews_delete_own" on public.reviews;
create policy "reviews_delete_own"
  on public.reviews for delete
  to authenticated
  using (auth.uid() = user_id);

-- ---- user_library_books (private: own rows only) ------------
drop policy if exists "user_library_books_all_own" on public.user_library_books;
create policy "user_library_books_all_own"
  on public.user_library_books for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---- user_book_covers (private: own rows only) --------------
drop policy if exists "user_book_covers_all_own" on public.user_book_covers;
create policy "user_book_covers_all_own"
  on public.user_book_covers for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---- book_recommendations (private: own rows only) ----------
drop policy if exists "book_recommendations_all_own" on public.book_recommendations;
create policy "book_recommendations_all_own"
  on public.book_recommendations for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);


-- ============================================================
-- 4. STORAGE BUCKETS
-- ============================================================
-- Two PRIVATE buckets (public = false):
--   * "library-files" — uploaded PDF / EPUB / MP3 / M4B files
--   * "covers"        — user-uploaded cover images
--
-- Every file must be uploaded under a folder named with the
-- owner's user id, e.g.  "<user-id>/my-book.epub"
-- The policies below only let a logged-in user read/write files
-- inside their own folder, so nobody can see anyone else's uploads.
-- ============================================================

insert into storage.buckets (id, name, public) values
  ('library-files', 'library-files', false),
  ('covers', 'covers', false)
on conflict (id) do nothing;

-- ---- library-files bucket -----------------------------------
drop policy if exists "library_files_select_own" on storage.objects;
create policy "library_files_select_own"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'library-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "library_files_insert_own" on storage.objects;
create policy "library_files_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'library-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "library_files_update_own" on storage.objects;
create policy "library_files_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'library-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'library-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "library_files_delete_own" on storage.objects;
create policy "library_files_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'library-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ---- covers bucket ------------------------------------------
drop policy if exists "covers_select_own" on storage.objects;
create policy "covers_select_own"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "covers_insert_own" on storage.objects;
create policy "covers_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "covers_update_own" on storage.objects;
create policy "covers_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "covers_delete_own" on storage.objects;
create policy "covers_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );


-- ============================================================
-- 5. NEW-USER TRIGGER
-- ============================================================
-- When someone registers (a row is inserted into auth.users),
-- automatically create their profiles row. The register page can
-- pass username / first_name / last_name / reading_preferences as
-- sign-up metadata; anything missing is left null/default, and if
-- no username is given we fall back to the part of the email
-- before the "@".
-- ============================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, username, first_name, last_name, reading_preferences)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'username', ''),
      split_part(new.email, '@', 1)
    ),
    new.raw_user_meta_data ->> 'first_name',
    new.raw_user_meta_data ->> 'last_name',
    coalesce(new.raw_user_meta_data -> 'reading_preferences', '{}'::jsonb)
  )
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- ============================================================
-- 6. SEED DATA — GENRES
-- ============================================================
-- The same 15 genres (names, descriptions, colors) as the old
-- MySQL seed in database/seed.sql.
-- ============================================================

insert into public.genres (name, description, color) values
  ('Fiction',            'Imaginative literature including novels, short stories, and novellas', '#8b5cf6'),
  ('Non-Fiction',        'Informative and factual literature',                                   '#06b6d4'),
  ('Mystery',            'Stories involving crime, detective work, and suspense',                '#ef4444'),
  ('Romance',            'Stories focusing on love relationships',                               '#ec4899'),
  ('Science Fiction',    'Speculative fiction dealing with futuristic concepts',                 '#3b82f6'),
  ('Fantasy',            'Fiction involving magical or supernatural elements',                   '#f59e0b'),
  ('Thriller',           'Stories designed to create excitement and suspense',                   '#dc2626'),
  ('Historical Fiction', 'Fiction set in the past with historical elements',                     '#7c3aed'),
  ('Biography',          'Non-fiction accounts of people''s lives',                              '#059669'),
  ('Self-Help',          'Books aimed at personal development and improvement',                  '#10b981'),
  ('Business',           'Books about business practices and entrepreneurship',                  '#6366f1'),
  ('Technology',         'Books about computers, programming, and digital innovation',           '#8b5cf6'),
  ('Psychology',         'Books about human behavior and mental processes',                      '#f97316'),
  ('Philosophy',         'Books exploring fundamental questions about existence',                '#6b7280'),
  ('Health & Fitness',   'Books about physical and mental well-being',                           '#22c55e')
on conflict (name) do nothing;


-- ============================================================
-- 7. SEED DATA — BOOKS
-- ============================================================
-- 30 popular books to start with (the 20 from database/seed.sql
-- plus 10 more across genres). Run the in-app importer
-- (import.html) afterwards to fill the catalogue out to
-- 50+ books per genre.
--
-- Notes:
--   * ISBNs are stored as 13 digits with no dashes. A few ISBNs in
--     the old MySQL seed were fake variants; the real ones are
--     used here (e.g. Verity 9781538724736, The Alchemist
--     9780062315007, The Psychology of Money 9780857197689,
--     It Ends With Us 9781501110368, The Midnight Library
--     9780525559474).
--   * Cover images come from Open Library by ISBN:
--     https://covers.openlibrary.org/b/isbn/<isbn>-L.jpg
--   * The genre is looked up by name, so no genre ids are assumed.
-- ============================================================

insert into public.books (
  isbn, title, author, publisher, publication_year, genre_id,
  description, cover_image_url, average_rating, total_reviews,
  page_count, language
)
select
  v.isbn, v.title, v.author, v.publisher, v.publication_year, g.id,
  v.description, v.cover_image_url, v.average_rating, v.total_reviews,
  v.page_count, v.language
from (values
  ('9781250301697', 'The Silent Patient', 'Alex Michaelides', 'Celadon Books', 2019, 'Mystery',
   'A psychological thriller about a woman who refuses to speak after allegedly murdering her husband. The story follows a psychotherapist who becomes obsessed with uncovering the truth.',
   'https://covers.openlibrary.org/b/isbn/9781250301697-L.jpg', 4.20, 1250, 336, 'English'),
  ('9781538724736', 'Verity', 'Colleen Hoover', 'Grand Central Publishing', 2018, 'Romance',
   'A dark romance thriller that will keep you guessing until the very end. A struggling writer takes a job to complete the remaining books of a successful author.',
   'https://covers.openlibrary.org/b/isbn/9781538724736-L.jpg', 4.10, 980, 331, 'English'),
  ('9781501110368', 'It Ends With Us', 'Colleen Hoover', 'Atria Books', 2016, 'Romance',
   'An emotional story about love, loss, and the strength to start over. A young woman finds herself in a complicated relationship that tests her strength.',
   'https://covers.openlibrary.org/b/isbn/9781501110368-L.jpg', 4.30, 2100, 384, 'English'),
  ('9780735211292', 'Atomic Habits', 'James Clear', 'Avery', 2018, 'Self-Help',
   'An easy and proven way to build good habits and break bad ones. A comprehensive guide to creating lasting change through small, incremental improvements.',
   'https://covers.openlibrary.org/b/isbn/9780735211292-L.jpg', 4.60, 1850, 320, 'English'),
  ('9781982137274', 'The Seven Husbands of Evelyn Hugo', 'Taylor Jenkins Reid', 'Atria Books', 2017, 'Romance',
   'A captivating story about a reclusive Hollywood icon who finally decides to tell her life story to an unknown journalist.',
   'https://covers.openlibrary.org/b/isbn/9781982137274-L.jpg', 4.40, 1650, 400, 'English'),
  ('9780525559474', 'The Midnight Library', 'Matt Haig', 'Viking', 2020, 'Fiction',
   'A novel about the infinite possibilities of life and the choices we make. A woman gets the chance to live different versions of her life.',
   'https://covers.openlibrary.org/b/isbn/9780525559474-L.jpg', 4.10, 1400, 304, 'English'),
  ('9780593099322', 'Project Hail Mary', 'Andy Weir', 'Ballantine Books', 2021, 'Science Fiction',
   'A science fiction adventure about humanity''s last hope for survival. A lone astronaut must save Earth from an extinction-level event.',
   'https://covers.openlibrary.org/b/isbn/9780593099322-L.jpg', 4.50, 1200, 496, 'English'),
  ('9780062315007', 'The Alchemist', 'Paulo Coelho', 'HarperOne', 1988, 'Fiction',
   'A philosophical novel about a young shepherd''s journey to find his personal legend. A timeless tale of following your dreams.',
   'https://covers.openlibrary.org/b/isbn/9780062315007-L.jpg', 4.20, 2800, 163, 'English'),
  ('9780062457714', 'The Subtle Art of Not Giving a F*ck', 'Mark Manson', 'HarperOne', 2016, 'Self-Help',
   'A counterintuitive approach to living a good life. A refreshing take on personal development and happiness.',
   'https://covers.openlibrary.org/b/isbn/9780062457714-L.jpg', 4.00, 1950, 224, 'English'),
  ('9780857197689', 'The Psychology of Money', 'Morgan Housel', 'Harriman House', 2020, 'Business',
   'Timeless lessons on wealth, greed, and happiness. A collection of short stories exploring the strange ways people think about money.',
   'https://covers.openlibrary.org/b/isbn/9780857197689-L.jpg', 4.40, 850, 256, 'English'),
  ('9780143127741', 'The Great Gatsby', 'F. Scott Fitzgerald', 'Scribner', 1925, 'Fiction',
   'A classic American novel about the mysterious Jay Gatsby and his obsession with the beautiful Daisy Buchanan.',
   'https://covers.openlibrary.org/b/isbn/9780143127741-L.jpg', 4.30, 3200, 180, 'English'),
  ('9780061120084', 'To Kill a Mockingbird', 'Harper Lee', 'J.B. Lippincott & Co.', 1960, 'Fiction',
   'A gripping tale of racial injustice and childhood innocence in the American South.',
   'https://covers.openlibrary.org/b/isbn/9780061120084-L.jpg', 4.50, 4500, 281, 'English'),
  ('9780451524935', '1984', 'George Orwell', 'Signet Classic', 1949, 'Science Fiction',
   'A dystopian social science fiction novel about totalitarian control and surveillance.',
   'https://covers.openlibrary.org/b/isbn/9780451524935-L.jpg', 4.20, 2800, 328, 'English'),
  ('9780141439518', 'Pride and Prejudice', 'Jane Austen', 'Penguin Classics', 1813, 'Romance',
   'A romantic novel about Elizabeth Bennet and Mr. Darcy, exploring themes of love, class, and social expectations.',
   'https://covers.openlibrary.org/b/isbn/9780141439518-L.jpg', 4.40, 3800, 432, 'English'),
  ('9780544003415', 'The Hobbit', 'J.R.R. Tolkien', 'Houghton Mifflin Harcourt', 1937, 'Fantasy',
   'A fantasy novel about a hobbit who goes on an unexpected journey to help dwarves reclaim their homeland.',
   'https://covers.openlibrary.org/b/isbn/9780544003415-L.jpg', 4.60, 4200, 310, 'English'),
  ('9780547928227', 'The Lord of the Rings', 'J.R.R. Tolkien', 'Houghton Mifflin Harcourt', 1954, 'Fantasy',
   'An epic high-fantasy novel about the quest to destroy the One Ring and defeat the Dark Lord Sauron.',
   'https://covers.openlibrary.org/b/isbn/9780547928227-L.jpg', 4.70, 5600, 1216, 'English'),
  ('9780439708180', 'Harry Potter and the Sorcerer''s Stone', 'J.K. Rowling', 'Scholastic', 1997, 'Fantasy',
   'The first book in the Harry Potter series, following a young wizard''s journey at Hogwarts School of Witchcraft and Wizardry.',
   'https://covers.openlibrary.org/b/isbn/9780439708180-L.jpg', 4.80, 6800, 309, 'English'),
  ('9780316769174', 'The Catcher in the Rye', 'J.D. Salinger', 'Little, Brown and Company', 1951, 'Fiction',
   'A coming-of-age story about teenager Holden Caulfield and his experiences in New York City.',
   'https://covers.openlibrary.org/b/isbn/9780316769174-L.jpg', 4.10, 2100, 277, 'English'),
  ('9780142000670', 'Of Mice and Men', 'John Steinbeck', 'Penguin Books', 1937, 'Fiction',
   'A tragic story about two displaced migrant ranch workers during the Great Depression.',
   'https://covers.openlibrary.org/b/isbn/9780142000670-L.jpg', 4.20, 1800, 107, 'English'),
  ('9780061122415', 'The Chronicles of Narnia', 'C.S. Lewis', 'HarperCollins', 1950, 'Fantasy',
   'A series of fantasy novels about children who discover the magical world of Narnia.',
   'https://covers.openlibrary.org/b/isbn/9780061122415-L.jpg', 4.50, 3400, 767, 'English'),
  -- 10 more well-known books across genres
  ('9780441172719', 'Dune', 'Frank Herbert', 'Ace Books', 1965, 'Science Fiction',
   'Paul Atreides journeys to the desert planet Arrakis, the only source of the spice melange, in this landmark of science fiction.',
   'https://covers.openlibrary.org/b/isbn/9780441172719-L.jpg', 4.60, 5200, 688, 'English'),
  ('9780756404741', 'The Name of the Wind', 'Patrick Rothfuss', 'DAW Books', 2007, 'Fantasy',
   'Kvothe — magician, musician, and legend — recounts his youth, his years at the University, and the tragedy that shaped him.',
   'https://covers.openlibrary.org/b/isbn/9780756404741-L.jpg', 4.50, 3100, 662, 'English'),
  ('9780062316097', 'Sapiens: A Brief History of Humankind', 'Yuval Noah Harari', 'Harper', 2015, 'Non-Fiction',
   'A sweeping history of humankind, from insignificant apes to rulers of the world, exploring biology, money, empires, and science.',
   'https://covers.openlibrary.org/b/isbn/9780062316097-L.jpg', 4.40, 3900, 443, 'English'),
  ('9780399590504', 'Educated', 'Tara Westover', 'Random House', 2018, 'Biography',
   'A memoir of a young woman who, kept out of school by her survivalist family, educates herself all the way to a PhD from Cambridge.',
   'https://covers.openlibrary.org/b/isbn/9780399590504-L.jpg', 4.40, 2700, 334, 'English'),
  ('9780374533557', 'Thinking, Fast and Slow', 'Daniel Kahneman', 'Farrar, Straus and Giroux', 2011, 'Psychology',
   'A Nobel laureate explains the two systems that drive the way we think — fast, intuitive thinking and slow, logical thinking.',
   'https://covers.openlibrary.org/b/isbn/9780374533557-L.jpg', 4.20, 2400, 499, 'English'),
  ('9780060850524', 'Brave New World', 'Aldous Huxley', 'Harper Perennial', 1932, 'Science Fiction',
   'A dystopian classic about a future society engineered for stability and pleasure, where individuality is the price of happiness.',
   'https://covers.openlibrary.org/b/isbn/9780060850524-L.jpg', 4.20, 2600, 288, 'English'),
  ('9780807014271', 'Man''s Search for Meaning', 'Viktor E. Frankl', 'Beacon Press', 1946, 'Philosophy',
   'A psychiatrist''s account of surviving the Holocaust and his conclusion that finding meaning is what sustains people through suffering.',
   'https://covers.openlibrary.org/b/isbn/9780807014271-L.jpg', 4.60, 3300, 165, 'English'),
  ('9781594631931', 'The Kite Runner', 'Khaled Hosseini', 'Riverhead Books', 2003, 'Historical Fiction',
   'A story of friendship, betrayal, and redemption set against the fall of Afghanistan''s monarchy and the rise of the Taliban.',
   'https://covers.openlibrary.org/b/isbn/9781594631931-L.jpg', 4.30, 2900, 371, 'English'),
  ('9780307588371', 'Gone Girl', 'Gillian Flynn', 'Crown Publishing', 2012, 'Thriller',
   'On their fifth anniversary, Amy Dunne disappears — and her husband Nick becomes the prime suspect in this twist-filled thriller.',
   'https://covers.openlibrary.org/b/isbn/9780307588371-L.jpg', 4.10, 3500, 415, 'English'),
  ('9780735219090', 'Where the Crawdads Sing', 'Delia Owens', 'G.P. Putnam''s Sons', 2018, 'Fiction',
   'Kya Clark, the "Marsh Girl" of the North Carolina coast, becomes a suspect when the town''s golden boy is found dead.',
   'https://covers.openlibrary.org/b/isbn/9780735219090-L.jpg', 4.40, 4100, 384, 'English')
) as v(isbn, title, author, publisher, publication_year, genre_name,
       description, cover_image_url, average_rating, total_reviews,
       page_count, language)
join public.genres g on g.name = v.genre_name
on conflict (isbn) do nothing;
