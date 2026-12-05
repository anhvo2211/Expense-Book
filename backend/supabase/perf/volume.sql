-- Large, fake dataset for performance work (LOCAL DATABASE ONLY).
--
--   docker exec -i supabase_db_Expense-Book psql -U postgres -d postgres < supabase/perf/volume.sql
--
-- 5,000 users, ~400,000 expenses across everyone, and one benchmark user
-- (a0000000-0000-0000-0000-000000000001, "Bench") with 3,000 expenses over
-- two years (a third split with friends), 300 transfers and 100 incomes.
-- Triggers are switched off while loading (session_replication_role), so the
-- script writes balanced ledgers and valid splits itself. Run
-- `supabase db reset` afterwards to get the small seed data back.

set session_replication_role = replica;
select setseed(0.42);

-- Users ---------------------------------------------------------------------
insert into public.profiles (user_id, display_name, email)
select ('00000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid, 'User ' || g, 'user' || g || '@bench.dev'
from generate_series(1, 5000) g;

insert into public.profiles (user_id, display_name, email)
values ('a0000000-0000-0000-0000-000000000001', 'Bench', 'bench@bench.dev');
select private.seed_default_categories('a0000000-0000-0000-0000-000000000001');

-- 50 friends (guests) of Bench
insert into public.profiles (user_id, display_name, is_guest, guest_owner)
select ('b0000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid, 'Friend ' || g, true, 'a0000000-0000-0000-0000-000000000001'
from generate_series(1, 50) g;
insert into public.friendships (user_id, friend_id, status)
select 'a0000000-0000-0000-0000-000000000001'::uuid, p.user_id, 'accepted'::public.friendship_status from public.profiles p
where p.guest_owner = 'a0000000-0000-0000-0000-000000000001'
union all
select p.user_id, 'a0000000-0000-0000-0000-000000000001'::uuid, 'accepted'::public.friendship_status from public.profiles p
where p.guest_owner = 'a0000000-0000-0000-0000-000000000001';

-- Accounts: a debit card per user; Bench also has a Visa -----------------------
insert into public.accounts (user_id, account_type_id, name, is_default)
select p.user_id, (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 'Debit', true
from public.profiles p where not p.is_guest and p.email like '%@bench.dev';
insert into public.accounts (user_id, account_type_id, name)
values ('a0000000-0000-0000-0000-000000000001', (select account_type_id from public.account_types where user_id is null and name = 'Credit Card'), 'Visa');

-- Merchants -----------------------------------------------------------------
insert into public.merchants (name, normalized_name)
select 'Store ' || g, 'store ' || g from generate_series(1, 20000) g;

-- Everyone else's expenses: 400,000, paid alone ---------------------------------
create temp table gen_txn (transaction_id bigint, uid uuid, amount numeric);
with ins as (
  insert into public.transactions (txn_type, paid_by, created_by, occurred_on, total_amount, subtotal)
  select 'expense', u, u, day, amount, amount
  from (select ('00000000-0000-4000-8000-' || lpad(to_hex(1 + (g % 5000)), 12, '0'))::uuid as u,
               (date '2025-01-01' + (random() * 729)::int) as day,
               round((1 + random() * 120)::numeric, 2) as amount
        from generate_series(1, 400000) g) src
  returning transaction_id, paid_by, total_amount
)
insert into gen_txn select transaction_id, paid_by, total_amount from ins;

insert into public.expense_splits (transaction_id, user_id, share_amount, split_method)
select transaction_id, uid, amount, 'equal' from gen_txn;

insert into public.ledger_entries (transaction_id, account_id, amount)
select g.transaction_id, a.account_id, -g.amount
from gen_txn g join public.accounts a on a.user_id = g.uid and a.is_default
union all
select transaction_id, private.external_account_id(), amount from gen_txn;

insert into public.transaction_places (transaction_id, merchant_id, position)
select transaction_id, (select min(merchant_id) from public.merchants where name = 'Store 1') + (transaction_id % 20000)::int, 0 from gen_txn;

insert into public.transaction_items (transaction_id, name, quantity, unit_price)
select transaction_id, 'Item', 1, amount from gen_txn;
insert into public.item_splits (item_id, user_id)
select i.item_id, g.uid from public.transaction_items i join gen_txn g using (transaction_id);

-- Bench: 3,000 expenses, a third shared with 1 to 3 friends --------------------
create temp table bench_txn (transaction_id bigint, amount numeric, people int, first_friend int);
with src as (
  select g, (date '2025-01-01' + (random() * 729)::int) as day,
         round((5 + random() * 150)::numeric, 2) as amount,
         case when random() < 0.33 then 2 + (random() * 2)::int else 1 end as people,
         1 + (random() * 46)::int as first_friend
  from generate_series(1, 3000) g
), ins as (
  insert into public.transactions (txn_type, paid_by, created_by, occurred_on, total_amount, subtotal)
  select 'expense', 'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', day, amount, amount
  from src order by g
  returning transaction_id, total_amount
), numbered as (
  select transaction_id, total_amount, row_number() over (order by transaction_id) as rn from ins
)
insert into bench_txn
select n.transaction_id, n.total_amount, s.people, s.first_friend
from numbered n join src s on s.g = n.rn;

insert into public.transaction_places (transaction_id, merchant_id, position)
select transaction_id, (select min(merchant_id) from public.merchants where name = 'Store 1') + (transaction_id % 20000)::int, 0 from bench_txn;

-- shares: equal, the payer takes the rounding remainder
insert into public.expense_splits (transaction_id, user_id, share_amount, split_method)
select b.transaction_id,
       case when k = 0 then 'a0000000-0000-0000-0000-000000000001'::uuid
            else ('b0000000-0000-4000-8000-' || lpad(to_hex(b.first_friend + k - 1), 12, '0'))::uuid end,
       case when k = 0 then b.amount - (b.people - 1) * floor(b.amount / b.people * 100) / 100
            else floor(b.amount / b.people * 100) / 100 end,
       'equal'
from bench_txn b cross join lateral generate_series(0, b.people - 1) k;

insert into public.ledger_entries (transaction_id, account_id, amount)
select b.transaction_id, (select account_id from public.accounts where user_id = 'a0000000-0000-0000-0000-000000000001' and name = 'Debit'), -b.amount from bench_txn b
union all
select b.transaction_id, private.external_account_id(), b.amount from bench_txn b;

insert into public.transaction_items (transaction_id, name, quantity, unit_price)
select transaction_id, 'Item', 1, amount from bench_txn;
insert into public.item_splits (item_id, user_id)
select i.item_id, s.user_id
from public.transaction_items i join bench_txn b using (transaction_id)
join public.expense_splits s on s.transaction_id = b.transaction_id;

-- Bench: 300 card payments (transfers) and 100 incomes --------------------------
with ins as (
  insert into public.transactions (txn_type, paid_by, created_by, occurred_on, total_amount, description)
  select 'transfer', 'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
         date '2025-01-01' + (random() * 729)::int, 50, 'Card bill'
  from generate_series(1, 300)
  returning transaction_id
)
insert into public.ledger_entries (transaction_id, account_id, amount)
select transaction_id, (select account_id from public.accounts where user_id = 'a0000000-0000-0000-0000-000000000001' and name = 'Debit'), -50 from ins
union all
select transaction_id, (select account_id from public.accounts where user_id = 'a0000000-0000-0000-0000-000000000001' and name = 'Visa'), 50 from ins;

with ins as (
  insert into public.transactions (txn_type, paid_by, created_by, occurred_on, total_amount, description)
  select 'income', 'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
         date '2025-01-01' + (random() * 729)::int, 2500, 'Salary'
  from generate_series(1, 100)
  returning transaction_id
)
insert into public.ledger_entries (transaction_id, account_id, amount)
select transaction_id, (select account_id from public.accounts where user_id = 'a0000000-0000-0000-0000-000000000001' and name = 'Debit'), 2500 from ins
union all
select transaction_id, private.external_account_id(), -2500 from ins;

set session_replication_role = origin;
analyze;

select (select count(*) from public.transactions) as transactions,
       (select count(*) from public.expense_splits) as expense_splits,
       (select count(*) from public.ledger_entries) as ledger_entries,
       (select count(*) from public.profiles) as profiles;
