-- Daily Lesson: private lessons, pushed to the phone at random moments.
-- Supabase (project personal-apps) → SQL Editor → paste → Run. Safe to run again.
-- Only touches objects whose name starts with "lesson_", plus the extensions pg_cron and pg_net.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- ── Tables ──────────────────────────────────────────────────────────────────
create table if not exists public.lesson_items (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  text         text not null check (length(btrim(text)) between 1 and 10000),
  active       boolean not null default true,
  created_at   timestamptz not null default clock_timestamp(),
  last_sent_at timestamptz
);
create index if not exists lesson_items_user on public.lesson_items (user_id, created_at);

create table if not exists public.lesson_devices (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Only Apple's push service, so the sender can't be pointed at other servers.
  endpoint   text not null check (endpoint ~ '^https://[a-z0-9-]+\.push\.apple\.com/'),
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now(),
  unique (user_id, endpoint)
);

-- Internal: planning and keys. The app itself has no access to these.
create table if not exists public.lesson_state (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  planned_day   date,
  round_started timestamptz not null default now()
);
create table if not exists public.lesson_plan (
  user_id uuid not null references auth.users (id) on delete cascade,
  send_at timestamptz not null,
  done    boolean not null default false,
  primary key (user_id, send_at)
);
create table if not exists public.lesson_secret (
  only_row      boolean primary key default true check (only_row),
  token         text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  vapid_public  text,
  vapid_private jsonb
);
insert into public.lesson_secret default values on conflict do nothing;

-- ── Access: only your own lessons and devices ───────────────────────────────
alter table public.lesson_items   enable row level security;
alter table public.lesson_devices enable row level security;
alter table public.lesson_state   enable row level security;
alter table public.lesson_plan    enable row level security;
alter table public.lesson_secret  enable row level security;

drop policy if exists "own lessons" on public.lesson_items;
create policy "own lessons" on public.lesson_items for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "own devices" on public.lesson_devices;
create policy "own devices" on public.lesson_devices for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.lesson_items, public.lesson_devices, public.lesson_state,
  public.lesson_plan, public.lesson_secret from public, anon, authenticated;
grant select, insert, update, delete on public.lesson_items, public.lesson_devices to authenticated;

-- ── Sending ─────────────────────────────────────────────────────────────────
-- Hands one lesson to the Edge Function "lesson-push". Without a lesson it only creates the keys.
create or replace function public.lesson_call(p_user uuid, p_lesson uuid) returns void
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://xbnjqbavbibxccfrywhi.supabase.co/functions/v1/lesson-push',
    body := jsonb_build_object('user', p_user, 'lesson', p_lesson),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-lesson-token', s.token),
    timeout_milliseconds := 15000)
  from public.lesson_secret s;
$$;

-- Random active lesson; nothing repeats until every active lesson had its turn.
create or replace function public.lesson_send_random(p_user uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_lesson uuid;
begin
  insert into public.lesson_state (user_id) values (p_user) on conflict do nothing;
  for attempt in 1..2 loop
    select i.id into v_lesson from public.lesson_items i, public.lesson_state s
      where i.user_id = p_user and s.user_id = p_user and i.active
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

-- 3 random moments between 09:00 and 21:00 (Amsterdam), at least an hour apart.
create or replace function public.lesson_moments(p_now timestamptz) returns setof timestamptz
language plpgsql volatile set search_path = '' as $$
declare
  per_day constant int := 3;
  gap     constant double precision := 3600;
  v_day   date := (p_now at time zone 'Europe/Amsterdam')::date;
  v_from  timestamptz := greatest((v_day + time '09:00') at time zone 'Europe/Amsterdam', p_now + interval '1 minute');
  v_span  double precision := extract(epoch from ((v_day + time '21:00') at time zone 'Europe/Amsterdam') - v_from);
  v_count int;
begin
  if v_span <= 0 then return; end if;
  v_count := least(per_day, floor(v_span / gap)::int + 1);
  return query
    select v_from + make_interval(secs => o.x + (row_number() over (order by o.x) - 1) * gap)
    from (select random() * (v_span - gap * (v_count - 1)) as x from generate_series(1, v_count)) o;
end;
$$;

-- Runs every 5 minutes: plans the day once, then sends what is due.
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
    update public.lesson_state set planned_day = v_day
      where user_id = v_user and planned_day is distinct from v_day;
    if found then
      delete from public.lesson_plan where user_id = v_user;
      insert into public.lesson_plan (user_id, send_at) select v_user, m from public.lesson_moments(now()) m;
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

-- ── For the app ─────────────────────────────────────────────────────────────
create or replace function public.lesson_send_now() returns uuid
language sql security definer set search_path = '' as $$
  select public.lesson_send_random(auth.uid()) where auth.uid() is not null;
$$;
create or replace function public.lesson_public_key() returns text
language sql stable security definer set search_path = '' as $$
  select vapid_public from public.lesson_secret;
$$;

-- ── For the Edge Function ───────────────────────────────────────────────────
create or replace function public.lesson_job(p_token text, p_user uuid, p_lesson uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'vapid_public', s.vapid_public, 'vapid_private', s.vapid_private,
    'text', (select i.text from public.lesson_items i where i.id = p_lesson and i.user_id = p_user),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
      from public.lesson_devices d where d.user_id = p_user), '[]'))
  from public.lesson_secret s where s.token = p_token;
$$;
create or replace function public.lesson_save_keys(p_public text, p_private jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.lesson_secret set vapid_public = p_public, vapid_private = p_private where vapid_public is null;
$$;
create or replace function public.lesson_drop_device(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.lesson_devices where id = p_id;
$$;

revoke execute on function
  public.lesson_call(uuid, uuid), public.lesson_send_random(uuid), public.lesson_moments(timestamptz), public.lesson_tick(),
  public.lesson_send_now(), public.lesson_public_key(),
  public.lesson_job(text, uuid, uuid), public.lesson_save_keys(text, jsonb), public.lesson_drop_device(uuid)
  from public, anon, authenticated;
grant execute on function public.lesson_send_now(), public.lesson_public_key() to authenticated;
grant execute on function public.lesson_job(text, uuid, uuid), public.lesson_save_keys(text, jsonb),
  public.lesson_drop_device(uuid) to service_role;

-- ── Schedule (UTC hours; covers 09:00–21:00 in summer and winter) ───────────
select cron.schedule('lesson-tick', '*/5 7-20 * * *', 'select public.lesson_tick()');
