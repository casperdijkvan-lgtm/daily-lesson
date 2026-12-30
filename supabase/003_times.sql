-- Daily Lesson: start time, end time and number of lessons per day, set on the edit page.
-- Supabase (project personal-apps) → SQL Editor → paste → Run. Safe to run again.
-- If you ever rerun 001, run 002 and this file after it.
alter table public.lesson_state
  add column if not exists from_time  time not null default '09:00',
  add column if not exists until_time time not null default '21:00',
  add column if not exists per_day    int  not null default 3;
-- At least 15 minutes per lesson, because lesson_tick runs every 5 minutes.
alter table public.lesson_state drop constraint if exists lesson_state_times;
alter table public.lesson_state add constraint lesson_state_times check (
  per_day between 0 and 20 and until_time - from_time >= greatest(per_day, 1) * interval '15 minutes');

-- Plans what is left of today: random moments between the start and end time (Amsterdam),
-- an hour apart, or closer together when there are many lessons for the time there is.
create or replace function public.lesson_plan_day(p_user uuid, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s       public.lesson_state;
  v_day   date := (p_now at time zone 'Europe/Amsterdam')::date;
  v_from  timestamptz;
  v_until timestamptz;
  v_span  double precision;
  v_gap   double precision;
  v_count int;
begin
  select * into s from public.lesson_state where user_id = p_user for update;
  if s.planned_day is distinct from v_day then
    delete from public.lesson_plan where user_id = p_user;
    update public.lesson_state set planned_day = v_day where user_id = p_user;
  else
    delete from public.lesson_plan where user_id = p_user and not done;
  end if;
  if s.per_day = 0 then return; end if;

  v_from  := (v_day + s.from_time) at time zone 'Europe/Amsterdam';
  -- 5 minutes earlier: that is how long a lesson can wait for the next lesson_tick.
  v_until := (v_day + s.until_time) at time zone 'Europe/Amsterdam' - interval '5 minutes';
  v_gap   := least(3600, extract(epoch from v_until - v_from) / s.per_day / 2);
  v_from  := greatest(v_from, p_now + interval '1 minute');
  v_span  := extract(epoch from v_until - v_from);
  if v_span <= 0 then return; end if;
  select least(s.per_day - count(*), floor(v_span / v_gap)::int + 1) into v_count
    from public.lesson_plan where user_id = p_user;
  insert into public.lesson_plan (user_id, send_at)
    select p_user, v_from + make_interval(secs => o.x + (row_number() over (order by o.x) - 1) * v_gap)
    from (select random() * (v_span - v_gap * (v_count - 1)) as x from generate_series(1, v_count)) o;
end;
$$;

-- Same as in 001, with the planning moved to lesson_plan_day.
create or replace function public.lesson_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid; v_at timestamptz;
  v_day date := (now() at time zone 'Europe/Amsterdam')::date;
begin
  for v_user in
    select distinct d.user_id from public.lesson_devices d
    where exists (select 1 from public.lesson_items i where i.user_id = d.user_id and i.active)
  loop
    insert into public.lesson_state (user_id) values (v_user) on conflict do nothing;
    if exists (select 1 from public.lesson_state where user_id = v_user and planned_day is distinct from v_day) then
      perform public.lesson_plan_day(v_user, now());
    end if;

    for v_at in
      update public.lesson_plan set done = true
        where user_id = v_user and not done and send_at <= now() returning send_at
    loop
      -- After an outage: skip what is long overdue instead of sending a pile at once.
      if v_at > now() - interval '30 minutes' then perform public.lesson_send_random(v_user); end if;
    end loop;
  end loop;
end;
$$;
drop function if exists public.lesson_moments(timestamptz);

-- ── For the edit page ───────────────────────────────────────────────────────
create or replace function public.lesson_times() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'from', to_char(coalesce(s.from_time, '09:00'), 'HH24:MI'),
    'until', to_char(coalesce(s.until_time, '21:00'), 'HH24:MI'),
    'per_day', coalesce(s.per_day, 3))
  from (select auth.uid() as id) me left join public.lesson_state s on s.user_id = me.id;
$$;
create or replace function public.lesson_save_times(p_from time, p_until time, p_per_day int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into public.lesson_state as s (user_id, from_time, until_time, per_day)
    values (auth.uid(), p_from, p_until, p_per_day)
    on conflict (user_id) do update set from_time = p_from, until_time = p_until, per_day = p_per_day;
  perform public.lesson_plan_day(auth.uid(), now());
end;
$$;

revoke execute on function public.lesson_plan_day(uuid, timestamptz), public.lesson_tick(),
  public.lesson_times(), public.lesson_save_times(time, time, int) from public, anon, authenticated;
grant execute on function public.lesson_times(), public.lesson_save_times(time, time, int) to authenticated;

-- All day, because the times can now be anything.
select cron.schedule('lesson-tick', '*/5 * * * *', 'select public.lesson_tick()');
