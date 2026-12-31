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
