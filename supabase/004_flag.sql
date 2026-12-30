-- Daily Lesson: flag a lesson in the app, deal with it on the edit page.
-- Supabase (project personal-apps) → SQL Editor → paste → Run. Safe to run again.
-- If you ever rerun 001, run 002, 003 and this file after it.
alter table public.lesson_items add column if not exists flagged_at timestamptz;

-- Same as in 001, but a flagged lesson is skipped until its flag is removed.
create or replace function public.lesson_send_random(p_user uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_lesson uuid;
begin
  insert into public.lesson_state (user_id) values (p_user) on conflict do nothing;
  for attempt in 1..2 loop
    select i.id into v_lesson from public.lesson_items i, public.lesson_state s
      where i.user_id = p_user and s.user_id = p_user and i.active and i.flagged_at is null
        and (i.last_sent_at is null or i.last_sent_at < s.round_started)
      order by random() limit 1;
    exit when v_lesson is not null;
    update public.lesson_state set round_started = clock_timestamp() where user_id = p_user;
  end loop;
  if v_lesson is not null then
    update public.lesson_items set last_sent_at = clock_timestamp() where id = v_lesson;
    perform public.lesson_call(p_user, v_lesson);
  end if;
  return v_lesson;
end;
$$;
