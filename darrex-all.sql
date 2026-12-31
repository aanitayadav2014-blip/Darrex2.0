-- Run once in Supabase: SQL Editor > New query > paste > Run
create table if not exists admins (user_id uuid primary key references auth.users on delete cascade);
create table if not exists requests (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  email text not null default (auth.jwt() ->> 'email'),
  title text not null check (char_length(title) between 3 and 100),
  service text not null check (char_length(service) <= 60),
  details text not null check (char_length(details) between 10 and 3000),
  status text not null default 'Received',
  admin_note text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists messages (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 2 and 100),
  email text not null check (char_length(email) <= 200),
  service text not null check (char_length(service) <= 60),
  message text not null check (char_length(message) between 10 and 3000),
  created_at timestamptz not null default now()
);
create table if not exists announcement (id int primary key check (id = 1), body text not null default '' check (char_length(body) <= 200));
insert into announcement (id) values (1) on conflict (id) do nothing;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

alter table admins enable row level security;
alter table requests enable row level security;
alter table messages enable row level security;
alter table announcement enable row level security;

grant select, insert, update on requests to authenticated;
grant insert on messages to anon, authenticated;
grant select on messages to authenticated;
grant select on announcement to anon, authenticated;
grant update on announcement to authenticated;

drop policy if exists "read own or admin" on requests;
create policy "read own or admin" on requests for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "create own" on requests;
create policy "create own" on requests for insert to authenticated
  with check (user_id = auth.uid() and email = auth.jwt() ->> 'email' and status = 'Received' and admin_note = '');
drop policy if exists "admin updates" on requests;
create policy "admin updates" on requests for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "anyone sends" on messages;
create policy "anyone sends" on messages for insert to anon, authenticated with check (true);
drop policy if exists "admin reads" on messages;
create policy "admin reads" on messages for select to authenticated using (is_admin());
drop policy if exists "anyone reads" on announcement;
create policy "anyone reads" on announcement for select using (true);
drop policy if exists "admin edits" on announcement;
create policy "admin edits" on announcement for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- AFTER you create your own account on the website, run this with your email:
-- insert into admins select id from auth.users where email = 'you@example.com';

-- Run after setup.sql (Supabase > SQL Editor > Run)
create table if not exists notes (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  folder text not null default 'General' check (char_length(folder) <= 40),
  body text not null default '' check (char_length(body) <= 20000),
  updated_at timestamptz not null default now()
);
alter table notes enable row level security;
grant select, insert, update, delete on notes to authenticated;
drop policy if exists "own notes" on notes;
create policy "own notes" on notes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

insert into storage.buckets (id, name, public, file_size_limit)
values ('darrex-cloud', 'darrex-cloud', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = 26214400;
drop policy if exists "Darrex Cloud users can view own files" on storage.objects;
drop policy if exists "Darrex Cloud users can upload own files" on storage.objects;
drop policy if exists "Darrex Cloud users can delete own files" on storage.objects;
drop policy if exists "Darrex Cloud users can view own files" on storage.objects;
create policy "Darrex Cloud users can view own files" on storage.objects for select to authenticated
  using (bucket_id = 'darrex-cloud' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Darrex Cloud users can upload own files" on storage.objects;
create policy "Darrex Cloud users can upload own files" on storage.objects for insert to authenticated
  with check (bucket_id = 'darrex-cloud' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Darrex Cloud users can delete own files" on storage.objects;
create policy "Darrex Cloud users can delete own files" on storage.objects for delete to authenticated
  using (bucket_id = 'darrex-cloud' and (storage.foldername(name))[1] = auth.uid()::text);

-- DARREX step 3: security. Run once after setup.sql and step2.sql.
-- Safe to run again. It does not delete your data.
begin;

create index if not exists requests_user_idx on public.requests (user_id, created_at desc);
create index if not exists notes_user_idx on public.notes (user_id, updated_at desc);
create index if not exists messages_email_idx on public.messages (lower(email), created_at);

-- Only the database and SQL Editor may touch the admin list
revoke all on public.admins from anon, authenticated;

-- 100 MB total per user, checked on the server
create or replace function public.darrex_quota() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  owner_folder text := split_part(new.name, '/', 1);
  total bigint;
begin
  if new.bucket_id <> 'darrex-cloud' then return new; end if;
  -- one upload per user is counted at a time
  perform pg_advisory_xact_lock(hashtextextended(owner_folder, 0));
  select coalesce(sum((metadata->>'size')::bigint), 0) into total
    from storage.objects
   where bucket_id = 'darrex-cloud'
     and split_part(name, '/', 1) = owner_folder
     and name <> new.name;
  if total + coalesce((new.metadata->>'size')::bigint, 0) > 104857600 then
    raise exception 'Storage limit of 100 MB reached';
  end if;
  return new;
end $$;
drop trigger if exists darrex_quota on storage.objects;
create trigger darrex_quota before insert or update on storage.objects
  for each row execute function public.darrex_quota();

-- Contact form: 3 per email and 30 in total each hour
create or replace function public.darrex_message_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('darrex_messages', 0));
  new.created_at := now();
  if (select count(*) from public.messages
       where lower(email) = lower(new.email) and created_at > now() - interval '1 hour') >= 3
     or (select count(*) from public.messages where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many messages. Try again later.';
  end if;
  return new;
end $$;
drop trigger if exists darrex_message_limit on public.messages;
create trigger darrex_message_limit before insert on public.messages
  for each row execute function public.darrex_message_limit();

commit;

-- DARREX step 4: account deletion. Safe to run again.
-- The website removes the user's private Cloud objects first, then calls this function.
begin;
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Log in first'; end if;
  if exists (select 1 from public.admins where user_id = me) then
    raise exception 'Admin accounts cannot be deleted here';
  end if;
  if exists (select 1 from storage.objects
    where bucket_id = 'darrex-cloud' and split_part(name, '/', 1) = me::text) then
    raise exception 'Cloud files remain. Delete them first, then retry account deletion';
  end if;
  -- Notes and project requests are removed by their auth.users foreign-key cascade.
  -- Contact messages are retained separately because they are not account-owned records.
  delete from auth.users where id = me;
  if not found then raise exception 'Account was not found'; end if;
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
commit;
