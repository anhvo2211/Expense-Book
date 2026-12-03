-- Row Level Security (design.md section 6).
-- Clients read through select policies. Money tables have no client write
-- policies (and no write privileges): writes go through security definer RPCs.

-- ---------------------------------------------------------------------------
-- Table privileges: defense in depth on top of RLS
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;

-- The only direct client writes, each narrowed further by a policy below.
grant update (display_name, home_currency) on public.profiles to authenticated;
grant insert (user_id, parent_id, name, icon), update (name, icon), delete on public.categories to authenticated;
grant insert (uploaded_by, storage_path, kind, ocr_status), delete on public.attachments to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers used inside policies. security definer avoids RLS recursion between
-- tables that reference each other; each one only ever answers about the
-- calling user.
-- ---------------------------------------------------------------------------

-- Is the caller a party to this transaction: creator, payer, in its splits,
-- or either side of its settlement?
create function private.is_party(p_txn bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
           select 1 from public.transactions t
           where t.transaction_id = p_txn
             and (select auth.uid()) in (t.created_by, t.paid_by))
      or exists (
           select 1 from public.expense_splits s
           where s.transaction_id = p_txn
             and s.user_id = (select auth.uid()))
      or exists (
           select 1 from public.settlements st
           where st.transaction_id = p_txn
             and (select auth.uid()) in (st.from_user, st.to_user));
$$;

-- Is the caller a member of this group?
create function private.is_group_member(p_group bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members m
    where m.group_id = p_group and m.user_id = (select auth.uid()));
$$;

-- May the caller put this person on an expense (as a sharer or the payer)?
-- Themselves, an accepted friend, one of their own guests, or a co-member of a group.
create function private.can_split_with(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user = (select auth.uid())
      or exists (
           select 1 from public.friendships f
           where f.user_id = (select auth.uid()) and f.friend_id = p_user and f.status = 'accepted')
      or exists (
           select 1 from public.profiles p
           where p.user_id = p_user and p.is_guest and p.guest_owner = (select auth.uid()))
      or exists (
           select 1 from public.group_members a
           join public.group_members b on b.group_id = a.group_id
           where a.user_id = (select auth.uid()) and b.user_id = p_user);
$$;

-- May the caller see this person's profile? Anyone they can split with, anyone
-- with a friendship row in either direction (so pending requests show a name),
-- and anyone they share an expense with.
create function private.is_connected(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_split_with(p_user)
      or exists (
           select 1 from public.friendships f
           where (f.user_id = (select auth.uid()) and f.friend_id = p_user)
              or (f.user_id = p_user and f.friend_id = (select auth.uid())))
      or exists (
           select 1 from public.expense_splits a
           join public.expense_splits b on b.transaction_id = a.transaction_id
           where a.user_id = (select auth.uid()) and b.user_id = p_user)
      or exists (
           select 1 from public.transactions t
           join public.expense_splits s on s.transaction_id = t.transaction_id
           where (t.paid_by = (select auth.uid()) and s.user_id = p_user)
              or (t.paid_by = p_user and s.user_id = (select auth.uid())))
      or exists (
           select 1 from public.settlements st
           where (st.from_user = (select auth.uid()) and st.to_user = p_user)
              or (st.from_user = p_user and st.to_user = (select auth.uid())));
$$;

-- Is this category built-in or the caller's own?
create function private.category_visible(p_category bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.categories c
    where c.category_id = p_category
      and (c.user_id is null or c.user_id = (select auth.uid())));
$$;

-- Is this merchant on a transaction the caller can see?
create function private.can_see_merchant(p_merchant bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.transactions t
    where t.merchant_id = p_merchant and private.is_party(t.transaction_id));
$$;

revoke execute on function private.is_party(bigint), private.is_group_member(bigint),
  private.can_split_with(uuid), private.is_connected(uuid), private.category_visible(bigint),
  private.can_see_merchant(bigint) from public;
grant execute on function private.is_party(bigint), private.is_group_member(bigint),
  private.can_split_with(uuid), private.is_connected(uuid), private.category_visible(bigint),
  private.can_see_merchant(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.friendships       enable row level security;
alter table public.groups            enable row level security;
alter table public.group_members     enable row level security;
alter table public.account_types     enable row level security;
alter table public.accounts          enable row level security;
alter table public.categories        enable row level security;
alter table public.merchants         enable row level security;
alter table public.transactions      enable row level security;
alter table public.ledger_entries    enable row level security;
alter table public.attachments       enable row level security;
alter table public.transaction_items enable row level security;
alter table public.item_splits       enable row level security;
alter table public.expense_splits    enable row level security;
alter table public.settlements       enable row level security;

-- People ---------------------------------------------------------------------
create policy "connected people read profiles" on public.profiles
  for select to authenticated using (private.is_connected(user_id));

create policy "users update their own profile" on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()) and not is_guest)
  with check (user_id = (select auth.uid()) and not is_guest);

create policy "both sides read friendships" on public.friendships
  for select to authenticated
  using ((select auth.uid()) in (user_id, friend_id));

create policy "members read groups" on public.groups
  for select to authenticated
  using (created_by = (select auth.uid()) or private.is_group_member(group_id));

create policy "members read group members" on public.group_members
  for select to authenticated using (private.is_group_member(group_id));

-- Money containers -----------------------------------------------------------
create policy "read built-in and own account types" on public.account_types
  for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));

create policy "owners read accounts" on public.accounts
  for select to authenticated using (user_id = (select auth.uid()));

create policy "read built-in and own categories" on public.categories
  for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));

create policy "users add own categories" on public.categories
  for insert to authenticated
  with check (user_id = (select auth.uid())
              and (parent_id is null or private.category_visible(parent_id)));

create policy "users rename own categories" on public.categories
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "users delete own categories" on public.categories
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "parties read merchants" on public.merchants
  for select to authenticated using (private.can_see_merchant(merchant_id));

-- Money events ---------------------------------------------------------------
create policy "parties read transactions" on public.transactions
  for select to authenticated using (private.is_party(transaction_id));

create policy "owners read their entries" on public.ledger_entries
  for select to authenticated using (
    exists (select 1 from public.accounts a
            where a.account_id = ledger_entries.account_id
              and a.user_id = (select auth.uid())));

create policy "uploader and parties read attachments" on public.attachments
  for select to authenticated
  using (uploaded_by = (select auth.uid())
         or (transaction_id is not null and private.is_party(transaction_id)));

create policy "users add their own unlinked attachments" on public.attachments
  for insert to authenticated
  with check (uploaded_by = (select auth.uid())
              and transaction_id is null
              and ocr_raw is null
              and ocr_status in ('none', 'pending')
              and split_part(storage_path, '/', 1) = (select auth.uid())::text);

create policy "users delete their own unlinked attachments" on public.attachments
  for delete to authenticated
  using (uploaded_by = (select auth.uid()) and transaction_id is null);

create policy "parties read items" on public.transaction_items
  for select to authenticated using (private.is_party(transaction_id));

create policy "parties read item splits" on public.item_splits
  for select to authenticated using (
    exists (select 1 from public.transaction_items i
            where i.item_id = item_splits.item_id
              and private.is_party(i.transaction_id)));

create policy "parties read splits" on public.expense_splits
  for select to authenticated using (private.is_party(transaction_id));

create policy "parties read settlements" on public.settlements
  for select to authenticated using (private.is_party(transaction_id));
