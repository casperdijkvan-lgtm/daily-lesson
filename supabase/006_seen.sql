-- Daily Lesson: remember which lessons you have seen in the app.
-- Supabase (project personal-apps) → SQL Editor → paste → Run. Safe to run again.
-- Holds the last_sent_at of the sending you saw, so a lesson that is sent again is new again.
do $$ begin
  if not exists (select from information_schema.columns
      where table_schema = 'public' and table_name = 'lesson_items' and column_name = 'seen_sent_at') then
    alter table public.lesson_items add column seen_sent_at timestamptz;
    update public.lesson_items set seen_sent_at = last_sent_at; -- start without old lessons marked as new
  end if;
end $$;
