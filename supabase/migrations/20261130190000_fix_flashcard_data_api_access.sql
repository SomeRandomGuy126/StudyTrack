-- Ensure flashcard tables are reachable through the Supabase Data API.
-- Row Level Security remains enabled and owner-only policies remain in place.
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.flashcard_decks to authenticated;
grant select, insert, update, delete on table public.flashcards to authenticated;

-- Refresh PostgREST's schema cache so newly exposed tables are recognised.
notify pgrst, 'reload schema';
