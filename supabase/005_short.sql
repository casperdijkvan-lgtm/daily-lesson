-- Daily Lesson: a text of at most 100 characters is shown without its title.
-- The notification then has the category above it. reader.js does the same in the app.
-- Supabase (project personal-apps) → SQL Editor → paste → Run. Safe to run again.
-- If you ever rerun 001 or 002, run this file after it.
create or replace function public.lesson_job(p_token text, p_user uuid, p_lesson uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'vapid_public', s.vapid_public, 'vapid_private', s.vapid_private,
    'title', (select case when length(i.text) <= 100 then i.category else i.title end
      from public.lesson_items i where i.id = p_lesson and i.user_id = p_user),
    'text', (select i.text from public.lesson_items i where i.id = p_lesson and i.user_id = p_user),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
      from public.lesson_devices d where d.user_id = p_user), '[]'))
  from public.lesson_secret s where s.token = p_token;
$$;
