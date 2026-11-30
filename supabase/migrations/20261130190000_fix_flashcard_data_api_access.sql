-- Create the deck table required by the flashcards UI.
-- The initial StudyTrack schema created flashcards but did not create decks.
create table if not exists public.flashcard_decks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  subject_id uuid references public.subjects(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.flashcards
  add column if not exists deck_id uuid references public.flashcard_decks(id) on delete set null;

create index if not exists idx_flashcard_decks_user on public.flashcard_decks(user_id);
create index if not exists idx_flashcards_deck on public.flashcards(deck_id);

alter table public.flashcard_decks enable row level security;
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.flashcard_decks to authenticated;
grant select, insert, update, delete on public.flashcards to authenticated;

drop policy if exists flashcard_decks_select_own on public.flashcard_decks;
create policy flashcard_decks_select_own on public.flashcard_decks
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists flashcard_decks_insert_own on public.flashcard_decks;
create policy flashcard_decks_insert_own on public.flashcard_decks
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists flashcard_decks_update_own on public.flashcard_decks;
create policy flashcard_decks_update_own on public.flashcard_decks
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists flashcard_decks_delete_own on public.flashcard_decks;
create policy flashcard_decks_delete_own on public.flashcard_decks
  for delete to authenticated using (auth.uid() = user_id);

notify pgrst, 'reload schema';
