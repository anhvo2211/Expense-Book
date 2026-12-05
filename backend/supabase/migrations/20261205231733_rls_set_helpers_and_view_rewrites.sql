-- Fix the N+1 queries inside row level security and the balance views.
--
-- Before: policies called a boolean function per row (private.is_party(id),
-- private.is_connected(user_id), private.can_see_merchant(id)). A query that
-- scanned 400,000 transactions ran is_party 400,000 times, and nothing could
-- use an index through the function. v_my_friends re-ran the whole pairwise
-- balance aggregate once per friend.
--
-- After: two set-returning helpers compute "the transactions I am part of" and
-- "the people I am connected to" once per query, each branch through an index.
-- Policies check membership in that set (a hashed lookup per row). The views
-- also join to the set explicitly, so the planner can start from it and fetch
-- rows by primary key. Who can see what does not change: the helpers apply
-- exactly the rules of is_party and is_connected (pgTAP tests 01, 05 and 17).
-- Measurements: design.md, "Performance".

-- ---------------------------------------------------------------------------
-- Set helpers. security definer so they can read the base tables without
-- recursing into RLS; stable, so each runs once per query.
-- ---------------------------------------------------------------------------

-- Every transaction the caller is a party to: created it, paid it, is in its
-- splits, or is either side of its settlement (the rules of private.is_party).
create function private.my_txn_ids() returns setof bigint
language sql stable security definer set search_path = '' rows 1000 as $$
  select transaction_id from public.transactions   where created_by = (select auth.uid())
  union
  select transaction_id from public.transactions   where paid_by    = (select auth.uid())
  union
  select transaction_id from public.expense_splits where user_id    = (select auth.uid())
  union
  select transaction_id from public.settlements    where from_user  = (select auth.uid())
  union
  select transaction_id from public.settlements    where to_user    = (select auth.uid());
$$;

-- Every person whose profile the caller may see (the rules of private.is_connected):
-- themselves, anyone with a friendship row either way, their guests, group
-- co-members, and anyone they share an expense or a settlement with.
create function private.my_people() returns setof uuid
language sql stable security definer set search_path = '' rows 200 as $$
  select (select auth.uid())
  union
  select friend_id from public.friendships where user_id = (select auth.uid())
  union
  select user_id from public.friendships where friend_id = (select auth.uid())
  union
  select user_id from public.profiles where is_guest and guest_owner = (select auth.uid())
  union
  select b.user_id from public.group_members a
  join public.group_members b on b.group_id = a.group_id
  where a.user_id = (select auth.uid())
  union
  select b.user_id from public.expense_splits a
  join public.expense_splits b on b.transaction_id = a.transaction_id
  where a.user_id = (select auth.uid())
  union
  select s.user_id from public.transactions t
  join public.expense_splits s on s.transaction_id = t.transaction_id
  where t.paid_by = (select auth.uid())
  union
  select t.paid_by from public.expense_splits s
  join public.transactions t on t.transaction_id = s.transaction_id
  where s.user_id = (select auth.uid())
  union
  select to_user from public.settlements where from_user = (select auth.uid())
  union
  select from_user from public.settlements where to_user = (select auth.uid());
$$;

revoke execute on function private.my_txn_ids(), private.my_people() from public;
grant execute on function private.my_txn_ids(), private.my_people() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Policies: membership in the set instead of a function call per row.
-- ---------------------------------------------------------------------------
drop policy "connected people read profiles" on public.profiles;
create policy "connected people read profiles" on public.profiles
  for select to authenticated using (user_id in (select private.my_people()));

drop policy "parties read transactions" on public.transactions;
create policy "parties read transactions" on public.transactions
  for select to authenticated using (transaction_id in (select private.my_txn_ids()));

drop policy "parties read splits" on public.expense_splits;
create policy "parties read splits" on public.expense_splits
  for select to authenticated using (transaction_id in (select private.my_txn_ids()));

drop policy "parties read settlements" on public.settlements;
create policy "parties read settlements" on public.settlements
  for select to authenticated using (transaction_id in (select private.my_txn_ids()));

drop policy "parties read items" on public.transaction_items;
create policy "parties read items" on public.transaction_items
  for select to authenticated using (transaction_id in (select private.my_txn_ids()));

drop policy "parties read item splits" on public.item_splits;
create policy "parties read item splits" on public.item_splits
  for select to authenticated using (
    item_id in (select i.item_id from public.transaction_items i
                where i.transaction_id in (select private.my_txn_ids())));

drop policy "parties read transaction places" on public.transaction_places;
create policy "parties read transaction places" on public.transaction_places
  for select to authenticated using (transaction_id in (select private.my_txn_ids()));

drop policy "parties read merchants" on public.merchants;
create policy "parties read merchants" on public.merchants
  for select to authenticated using (
    merchant_id in (select tp.merchant_id from public.transaction_places tp
                    where tp.transaction_id in (select private.my_txn_ids())));

drop policy "uploader and parties read attachments" on public.attachments;
create policy "uploader and parties read attachments" on public.attachments
  for select to authenticated
  using (uploaded_by = (select auth.uid())
         or transaction_id in (select private.my_txn_ids()));

-- ---------------------------------------------------------------------------
-- v_my_balances: only the pairs that involve me, each side through an index,
-- instead of every visible pair filtered afterwards. Same columns and signs:
-- amount > 0 means they owe me.
-- ---------------------------------------------------------------------------
create or replace view public.v_my_balances with (security_invoker = true) as
with mine as (
  -- I paid; others' shares are owed to me
  select s.user_id as other_user, s.share_amount as amount
  from public.transactions t
  join public.expense_splits s on s.transaction_id = t.transaction_id
  where t.paid_by = (select auth.uid()) and t.txn_type = 'expense' and s.user_id <> t.paid_by
  union all
  -- someone else paid; my share is owed to them
  select t.paid_by, -s.share_amount
  from public.expense_splits s
  join public.transactions t on t.transaction_id = s.transaction_id
  where s.user_id = (select auth.uid()) and t.txn_type = 'expense' and t.paid_by <> s.user_id
  union all
  -- I paid someone back: I owe them less
  select st.to_user, st.amount from public.settlements st where st.from_user = (select auth.uid())
  union all
  -- someone paid me back: they owe me less
  select st.from_user, -st.amount from public.settlements st where st.to_user = (select auth.uid())
)
-- group first (one row per person), then look each person up once
, totals as (
  select other_user, sum(amount) as amount from mine group by other_user having sum(amount) <> 0
)
select p.user_id as other_user,
       p.display_name,
       p.is_guest,
       t.amount::numeric(12,2) as amount
from totals t
join public.profiles p on p.user_id = t.other_user;

-- v_my_friends: balances computed once, not once per friend.
create or replace view public.v_my_friends with (security_invoker = true) as
with balances as materialized (
  select other_user, amount from public.v_my_balances
)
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
left join balances b on b.other_user = p.user_id
where (select auth.uid()) in (f.user_id, f.friend_id)
  -- an accepted friendship has two rows: list it once, from my side
  and (f.user_id = (select auth.uid()) or f.status <> 'accepted');

-- ---------------------------------------------------------------------------
-- v_my_expenses and v_my_transactions: start from my transactions (semi-join
-- on the set, then primary-key lookups) instead of scanning every expense.
-- Same columns, same rows.
-- ---------------------------------------------------------------------------
create or replace view public.v_my_expenses with (security_invoker = true) as
select t.transaction_id,
       t.occurred_on,
       t.description,
       (select string_agg(m.name, ', ' order by tp.position, m.name)
        from public.transaction_places tp
        join public.merchants m on m.merchant_id = tp.merchant_id
        where tp.transaction_id = t.transaction_id) as place_names,
       t.category_id,
       c.name             as category_name,
       t.total_amount,
       t.currency,
       coalesce(s.share_amount, 0)::numeric(12,2) as my_share,
       t.paid_by,
       payer.display_name as paid_by_name,
       t.paid_by = (select auth.uid()) as i_paid,
       t.created_by,
       exists (select 1 from public.attachments a where a.transaction_id = t.transaction_id) as has_receipt,
       (select count(*) from public.expense_splits x where x.transaction_id = t.transaction_id)::int as people_count
from public.transactions t
left join public.expense_splits s
  on s.transaction_id = t.transaction_id and s.user_id = (select auth.uid())
left join public.categories c  on c.category_id = t.category_id
join public.profiles payer     on payer.user_id = t.paid_by
where t.transaction_id in (select private.my_txn_ids())
  and t.txn_type = 'expense'
  and (s.user_id is not null or t.paid_by = (select auth.uid()));

create or replace view public.v_my_transactions with (security_invoker = true) as
select t.transaction_id,
       t.occurred_on,
       t.txn_type,
       t.description,
       (select string_agg(m.name, ', ' order by tp.position, m.name)
        from public.transaction_places tp
        join public.merchants m on m.merchant_id = tp.merchant_id
        where tp.transaction_id = t.transaction_id) as place_names,
       c.name             as category_name,
       t.total_amount,
       t.currency,
       (case t.txn_type
          when 'expense'  then coalesce(s.share_amount, 0)
          when 'transfer' then t.total_amount
          else mine.net
        end)::numeric(12,2) as my_amount,
       mine.account_names,
       t.paid_by,
       payer.display_name as paid_by_name,
       t.paid_by = (select auth.uid()) as i_paid,
       (select count(*) from public.expense_splits x where x.transaction_id = t.transaction_id)::int as people_count
from public.transactions t
left join public.expense_splits s
  on s.transaction_id = t.transaction_id and s.user_id = (select auth.uid())
left join lateral (
  select sum(le.amount) as net,
         string_agg(a.name, case when t.txn_type = 'transfer' then ' → ' else ', ' end
                    order by le.amount, a.name) as account_names   -- money out first
  from public.ledger_entries le
  join public.accounts a on a.account_id = le.account_id
  where le.transaction_id = t.transaction_id
    and a.user_id = (select auth.uid())
) mine on true
left join public.categories c on c.category_id = t.category_id
join public.profiles payer    on payer.user_id = t.paid_by
where t.transaction_id in (select private.my_txn_ids())
  and ((t.txn_type = 'expense' and (s.user_id is not null or t.paid_by = (select auth.uid())))
       or (t.txn_type <> 'expense' and mine.account_names is not null));

-- ---------------------------------------------------------------------------
-- Covering index for the path Home, Calendar and balances all take: "my
-- splits, joined to their transaction's date, type and payer". With it that
-- join is an index-only scan instead of a table visit per split.
-- (A covering index on expense_splits (user_id, transaction_id) include
-- (share_amount) was measured too and left out: it made the planner rescan all
-- of my splits for every row of the calendar list, 30 ms -> 40 ms.)
-- ---------------------------------------------------------------------------
create index transactions_id_date_type_payer_idx
  on public.transactions (transaction_id) include (occurred_on, txn_type, paid_by);

-- ---------------------------------------------------------------------------
-- get_expenses_with: my expenses that involve one friend (they paid or share
-- it), newest first, in one query. The person screen used to fetch the
-- friend's split ids first and send them all back in the URL.
-- ---------------------------------------------------------------------------
create function public.get_expenses_with(p_friend uuid, p_limit int default 50)
returns setof public.v_my_expenses
language sql stable security invoker set search_path = '' as $$
  select e.*
  from public.v_my_expenses e
  where e.paid_by = p_friend
     or exists (select 1 from public.expense_splits s
                where s.transaction_id = e.transaction_id and s.user_id = p_friend)
  order by e.occurred_on desc, e.transaction_id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;
revoke execute on function public.get_expenses_with(uuid, int) from public, anon;
grant execute on function public.get_expenses_with(uuid, int) to authenticated;
