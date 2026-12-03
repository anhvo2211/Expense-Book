-- Friends, guests and groups.
-- A friend is a registered user with an accepted friendship (stored as two
-- rows, one per direction). A guest is a placeholder profile owned by the
-- user who created it, for splitting with someone who has not signed up.
-- When that person joins, merge_guest moves the guest's history onto them.

create function public.send_friend_request(p_email text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := private.require_uid();
  v_friend uuid;
begin
  select user_id into v_friend from public.profiles
  where lower(email) = lower(btrim(p_email)) and not is_guest;
  if v_friend is null then
    raise exception 'no user with that email' using errcode = '22023';
  end if;
  if v_friend = v_uid then
    raise exception 'you cannot add yourself' using errcode = '22023';
  end if;
  if exists (select 1 from public.friendships
             where user_id = v_friend and friend_id = v_uid and status = 'blocked') then
    raise exception 'no user with that email' using errcode = '22023';
  end if;

  -- they already asked me: accept instead
  if exists (select 1 from public.friendships
             where user_id = v_friend and friend_id = v_uid and status = 'pending') then
    update public.friendships set status = 'accepted' where user_id = v_friend and friend_id = v_uid;
    insert into public.friendships (user_id, friend_id, status) values (v_uid, v_friend, 'accepted')
    on conflict (user_id, friend_id) do update set status = 'accepted';
    return v_friend;
  end if;

  insert into public.friendships (user_id, friend_id, status) values (v_uid, v_friend, 'pending')
  on conflict (user_id, friend_id) do nothing;
  return v_friend;
end $$;

create function public.respond_friend_request(p_requester uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
begin
  perform 1 from public.friendships
  where user_id = p_requester and friend_id = v_uid and status = 'pending'
  for update;
  if not found then
    raise exception 'no pending request from that user' using errcode = '22023';
  end if;

  if coalesce(p_accept, false) then
    update public.friendships set status = 'accepted' where user_id = p_requester and friend_id = v_uid;
    insert into public.friendships (user_id, friend_id, status) values (v_uid, p_requester, 'accepted')
    on conflict (user_id, friend_id) do update set status = 'accepted';
  else
    delete from public.friendships where user_id = p_requester and friend_id = v_uid;
  end if;
end $$;

create function public.add_guest(p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_uid();
  v_name  text := btrim(p_display_name);
  v_guest uuid;
begin
  if v_name is null or v_name = '' then
    raise exception 'name is required' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles
             where guest_owner = v_uid and lower(display_name) = lower(v_name)) then
    raise exception 'you already have a guest named "%"', v_name using errcode = '22023';
  end if;

  insert into public.profiles (display_name, home_currency, is_guest, guest_owner)
  select v_name, home_currency, true, v_uid from public.profiles where user_id = v_uid
  returning user_id into v_guest;

  insert into public.friendships (user_id, friend_id, status) values
    (v_uid, v_guest, 'accepted'),
    (v_guest, v_uid, 'accepted');
  return v_guest;
end $$;

create function public.create_group(p_name text, p_members uuid[]) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := private.require_uid();
  v_name   text := btrim(p_name);
  v_member uuid;
  v_group  bigint;
begin
  if v_name is null or v_name = '' then
    raise exception 'name is required' using errcode = '22023';
  end if;
  foreach v_member in array coalesce(p_members, '{}') loop
    if not private.can_split_with(v_member) then
      raise exception 'groups can only include your friends' using errcode = '22023';
    end if;
  end loop;

  insert into public.groups (name, created_by) values (v_name, v_uid) returning group_id into v_group;
  insert into public.group_members (group_id, user_id)
  select v_group, m from (select v_uid as m union select unnest(coalesce(p_members, '{}'))) x
  on conflict do nothing;
  return v_group;
end $$;

-- Move a guest's history onto a real friend who has joined, then delete the guest.
create function public.merge_guest(p_guest uuid, p_friend uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
begin
  perform 1 from public.profiles where user_id = p_guest and is_guest and guest_owner = v_uid for update;
  if not found then
    raise exception 'guest not found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.friendships f join public.profiles p on p.user_id = f.friend_id
                 where f.user_id = v_uid and f.friend_id = p_friend and f.status = 'accepted'
                   and not p.is_guest) then
    raise exception 'merge into a registered friend' using errcode = '22023';
  end if;
  if exists (select 1 from public.expense_splits a
             join public.expense_splits b on b.transaction_id = a.transaction_id
             where a.user_id = p_guest and b.user_id = p_friend)
     or exists (select 1 from public.transactions t
                join public.expense_splits s on s.transaction_id = t.transaction_id
                where (t.paid_by = p_guest and s.user_id = p_friend)
                   or (t.paid_by = p_friend and s.user_id = p_guest)) then
    raise exception 'the guest and the friend are on the same expense; edit it first' using errcode = '22023';
  end if;

  update public.item_splits    set user_id   = p_friend where user_id   = p_guest;
  update public.expense_splits set user_id   = p_friend where user_id   = p_guest;
  update public.transactions   set paid_by   = p_friend where paid_by   = p_guest;
  update public.settlements    set from_user = p_friend where from_user = p_guest;
  update public.settlements    set to_user   = p_friend where to_user   = p_guest;
  insert into public.group_members (group_id, user_id)
  select group_id, p_friend from public.group_members where user_id = p_guest
  on conflict do nothing;
  delete from public.profiles where user_id = p_guest;   -- friendships and memberships cascade
end $$;

revoke execute on function
  public.send_friend_request(text),
  public.respond_friend_request(uuid, boolean),
  public.add_guest(text),
  public.create_group(text, uuid[]),
  public.merge_guest(uuid, uuid)
from public, anon;

grant execute on function
  public.send_friend_request(text),
  public.respond_friend_request(uuid, boolean),
  public.add_guest(text),
  public.create_group(text, uuid[]),
  public.merge_guest(uuid, uuid)
to authenticated;

-- My friends and guests with their current balance, for pickers and lists.
create view public.v_my_friends with (security_invoker = true) as
select p.user_id,
       p.display_name,
       p.email,
       p.is_guest,
       f.status,
       f.user_id = (select auth.uid()) as requested_by_me,
       coalesce(b.amount, 0)::numeric(12,2) as balance   -- positive: they owe me
from public.friendships f
join public.profiles p
  on p.user_id = case when f.user_id = (select auth.uid()) then f.friend_id else f.user_id end
left join public.v_my_balances b on b.other_user = p.user_id
where (select auth.uid()) in (f.user_id, f.friend_id)
  -- an accepted friendship has two rows: list it once, from my side
  and (f.user_id = (select auth.uid()) or f.status <> 'accepted');

revoke all on public.v_my_friends from anon;
grant select on public.v_my_friends to authenticated;
