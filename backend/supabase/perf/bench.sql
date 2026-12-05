-- The app's common reads, as the benchmark user, with explain (analyze, buffers).
-- Load supabase/perf/volume.sql first (local database only), then:
--
--   docker exec -i supabase_db_Expense-Book psql -U postgres -d postgres < supabase/perf/bench.sql
--
-- Each query runs as the `authenticated` role with Bench's JWT claims, so RLS
-- applies exactly as it does for the app.

\set bench '\'{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}\''
begin;
set local role authenticated;
select set_config('request.jwt.claims', :bench, true);

-- warm the cache once so every query is measured warm
select count(*) from public.v_my_transactions where occurred_on >= '2026-06-01' and occurred_on < '2026-07-01';

\echo '### Q1 calendar month list (v_my_transactions, one month)'
explain (analyze, buffers, costs off)
select * from public.v_my_transactions
where occurred_on >= '2026-06-01' and occurred_on < '2026-07-01'
order by occurred_on desc, transaction_id desc;

\echo '### Q2 calendar day totals (get_calendar_month)'
explain (analyze, buffers, costs off)
select * from public.get_calendar_month('2026-06-15');

\echo '### Q3 home summary (get_home_summary)'
explain (analyze, buffers, costs off)
select * from public.get_home_summary('2026-06-15');

\echo '### Q4 places (v_my_places)'
explain (analyze, buffers, costs off)
select * from public.v_my_places order by last_visit desc, name;

\echo '### Q5 friends with balances (v_my_friends)'
explain (analyze, buffers, costs off)
select * from public.v_my_friends order by display_name;

\echo '### Q6 one expense with its splits and items (expense detail)'
explain (analyze, buffers, costs off)
select t.transaction_id, t.total_amount,
       (select json_agg(s) from public.expense_splits s where s.transaction_id = t.transaction_id) as splits,
       (select json_agg(i) from public.transaction_items i where i.transaction_id = t.transaction_id) as items
from public.transactions t
where t.transaction_id = (select max(transaction_id) from public.transactions where txn_type = 'expense' and created_by = 'a0000000-0000-0000-0000-000000000001');

\echo '### Q7 expenses shared with one friend (person screen)'
explain (analyze, buffers, costs off)
select * from public.v_my_expenses e
where e.transaction_id in (select transaction_id from public.expense_splits where user_id = 'b0000000-0000-4000-8000-000000000005')
order by occurred_on desc limit 50;

rollback;
