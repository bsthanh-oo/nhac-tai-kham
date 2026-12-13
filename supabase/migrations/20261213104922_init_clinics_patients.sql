create table public.clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  invite_code text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
  msg_template text,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.clinic_members (
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  email text,
  joined_at timestamptz not null default now(),
  primary key (clinic_id, user_id)
);
create index on public.clinic_members(user_id);

create table public.patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  name text not null,
  dob date,
  pid text,
  dx text,
  exam date,
  due date,
  phone text,
  note text,
  reminded_at date,
  done_at date,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.patients(clinic_id, due);
create unique index patients_clinic_pid on public.patients(clinic_id, pid) where pid is not null and pid <> '';

create or replace function public.is_member(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.clinic_members m where m.clinic_id = c and m.user_id = auth.uid())
$$;
create or replace function public.is_owner(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.clinic_members m where m.clinic_id = c and m.user_id = auth.uid() and m.role = 'owner')
$$;

create or replace function public.create_clinic(p_name text) returns public.clinics
language plpgsql security definer set search_path = '' as $$
declare r public.clinics;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.clinics(name, created_by) values (trim(p_name), auth.uid()) returning * into r;
  insert into public.clinic_members(clinic_id, user_id, role, email)
    values (r.id, auth.uid(), 'owner', auth.jwt()->>'email');
  return r;
end $$;

create or replace function public.join_clinic(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select id into c from public.clinics where invite_code = upper(trim(p_code));
  if c is null then raise exception 'Mã mời không đúng'; end if;
  insert into public.clinic_members(clinic_id, user_id, role, email)
    values (c, auth.uid(), 'member', auth.jwt()->>'email')
    on conflict do nothing;
  return c;
end $$;

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at = now(); return new; end $$;
create trigger patients_touch before update on public.patients for each row execute function public.touch_updated_at();

revoke execute on function public.is_member(uuid), public.is_owner(uuid), public.create_clinic(text), public.join_clinic(text) from public, anon;
grant execute on function public.is_member(uuid), public.is_owner(uuid), public.create_clinic(text), public.join_clinic(text) to authenticated;

alter table public.clinics enable row level security;
alter table public.clinic_members enable row level security;
alter table public.patients enable row level security;

create policy "members read clinic" on public.clinics for select to authenticated using (public.is_member(id));
create policy "owner updates clinic" on public.clinics for update to authenticated using (public.is_owner(id)) with check (public.is_owner(id));
create policy "owner deletes clinic" on public.clinics for delete to authenticated using (public.is_owner(id));

create policy "members read members" on public.clinic_members for select to authenticated using (public.is_member(clinic_id));
create policy "owner or self removes member" on public.clinic_members for delete to authenticated
  using ((public.is_owner(clinic_id) and role <> 'owner') or (user_id = auth.uid() and role <> 'owner'));

create policy "members read patients" on public.patients for select to authenticated using (public.is_member(clinic_id));
create policy "members add patients" on public.patients for insert to authenticated with check (public.is_member(clinic_id));
create policy "members edit patients" on public.patients for update to authenticated using (public.is_member(clinic_id)) with check (public.is_member(clinic_id));
create policy "members delete patients" on public.patients for delete to authenticated using (public.is_member(clinic_id));

revoke all on public.clinics, public.clinic_members, public.patients from anon;
