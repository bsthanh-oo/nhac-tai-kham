-- Thông báo đẩy lúc 7h00 sáng (giờ VN) cho ngày có bệnh nhân hẹn tái khám.
create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;
create table app_private.settings (key text primary key, value text not null);
revoke all on app_private.settings from public, anon, authenticated;
insert into app_private.settings(key, value) values ('cron_secret', encode(extensions.gen_random_bytes(32), 'hex'));
-- vapid_public / vapid_private được hàm daily-push tự tạo ở lần gọi "init" đầu tiên.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
create policy "own subs read" on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy "own subs add" on public.push_subscriptions for insert to authenticated with check (user_id = auth.uid());
create policy "own subs edit" on public.push_subscriptions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own subs delete" on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());
revoke all on public.push_subscriptions from anon;

create or replace function public.get_vapid_public_key() returns text
language sql stable security definer set search_path = '' as $$
  select value from app_private.settings where key = 'vapid_public'
$$;
revoke execute on function public.get_vapid_public_key() from public, anon;
grant execute on function public.get_vapid_public_key() to authenticated;

create or replace function public.push_get_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from app_private.settings
$$;
create or replace function public.push_set_setting(k text, v text) returns void
language sql security definer set search_path = '' as $$
  insert into app_private.settings(key, value) values (k, v) on conflict (key) do update set value = excluded.value
$$;
create or replace function public.push_due_today(d date) returns table(user_id uuid, n bigint, names text[])
language sql stable security definer set search_path = '' as $$
  select m.user_id, count(*), (array_agg(p.name order by p.name))[1:5]
  from public.patients p join public.clinic_members m on m.clinic_id = p.clinic_id
  where p.due = d and p.done_at is null
  group by m.user_id
$$;
revoke execute on function public.push_get_settings(), public.push_set_setting(text, text), public.push_due_today(date) from public, anon, authenticated;
grant execute on function public.push_get_settings(), public.push_set_setting(text, text), public.push_due_today(date) to service_role;

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- 00:00 UTC = 7h00 giờ Việt Nam
select cron.schedule('daily-push-7am-vn', '0 0 * * *', $$
  select net.http_post(
    url := 'https://tssedfvsjvrqwlndvxre.supabase.co/functions/v1/daily-push',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select value from app_private.settings where key='cron_secret')),
    body := '{"action":"daily"}'::jsonb,
    timeout_milliseconds := 60000);
$$);
