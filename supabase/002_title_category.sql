-- Daily Lesson: every lesson has a title (shown in the notification) and a category.
-- Supabase (project personal-apps) → SQL Editor → paste → Run. Safe to run again.
-- Needs an empty lesson_items the first time: existing lessons would have neither.
-- Then deploy lesson-push.ts again. If you ever rerun 001, run this file after it.
alter table public.lesson_items
  add column if not exists title    text not null check (length(btrim(title)) between 1 and 100),
  add column if not exists category text not null check (length(btrim(category)) between 1 and 60);

-- Same as in 001, plus the title.
create or replace function public.lesson_job(p_token text, p_user uuid, p_lesson uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'vapid_public', s.vapid_public, 'vapid_private', s.vapid_private,
    'title', (select i.title from public.lesson_items i where i.id = p_lesson and i.user_id = p_user),
    'text', (select i.text from public.lesson_items i where i.id = p_lesson and i.user_id = p_user),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
      from public.lesson_devices d where d.user_id = p_user), '[]'))
  from public.lesson_secret s where s.token = p_token;
$$;
