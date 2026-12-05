-- Budgets: set (create or change), progress against my spending, delete,
-- bad input, and privacy.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select set_config('test.guest', public.add_guest('Bob')::text, true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 1000);
select set_config('test.food', (select category_id::text from public.categories
  where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and name = 'Food' and kind = 'expense'), true);
select set_config('test.salary', (select category_id::text from public.categories
  where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and name = 'Salary' and kind = 'income'), true);

-- December: 60 of food (one shared: my share 20 of 40), 30 transport. November: 100 of food.
select public.create_expense('2026-12-02', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), p_total => 40,
  p_category_id => current_setting('test.food')::bigint);
select public.create_expense('2026-12-03', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), p_total => 40,
  p_category_id => current_setting('test.food')::bigint,
  p_split_with => array['aaaaaaaa-0000-0000-0000-000000000001', current_setting('test.guest')]::uuid[]);
select public.create_expense('2026-12-04', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), p_total => 30,
  p_category_id => (select category_id from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and name = 'Transport'));
select public.create_expense('2026-11-20', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), p_total => 100,
  p_category_id => current_setting('test.food')::bigint);
set constraints all immediate;
set constraints all deferred;

set local role authenticated;
select lives_ok($$ select public.set_budget(500) $$, 'set a total monthly budget');
select lives_ok($$ select public.set_budget(50, current_setting('test.food')::bigint) $$, 'set a food budget');
select lives_ok($$ select public.set_budget(80, current_setting('test.food')::bigint) $$, 'setting it again changes it');
select is((select count(*)::int from public.budgets), 2, 'one total budget and one per category');
select set_config('test.budget', (select budget_id::text from public.budgets where category_id is not null), true);

select results_eq($$ select name, budget, spent, remaining, pct_used from public.get_budget_progress('2026-12-15') $$,
  $$ values ('All spending', 500.00::numeric, 90.00::numeric, 410.00::numeric, 18.0::numeric),
            ('Food', 80.00, 60.00, 20.00, 75.0) $$,
  'progress counts my share this month only; the total budget comes first');
select is((select remaining from public.get_budget_progress('2026-11-15') where name = 'Food'), -20.00::numeric,
  'over budget shows a negative remaining');

select throws_ok($$ select public.set_budget(0) $$, '22023', null, 'a budget must be more than 0');
select throws_ok($$ select public.set_budget(10, current_setting('test.salary')::bigint) $$, '22023', null,
  'an income category cannot have a budget');
select throws_ok($$ insert into public.budgets (user_id, amount) values ('aaaaaaaa-0000-0000-0000-000000000001', 5) $$,
  '42501', null, 'the app cannot write budgets directly');

-- Eve
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select is((select count(*)::int from public.budgets), 0, 'Eve cannot read Alice''s budgets');
select throws_ok($$ select public.set_budget(10, current_setting('test.food')::bigint) $$, '22023', null,
  'nor budget Alice''s category');
select throws_ok($$ select public.delete_budget(current_setting('test.budget')::bigint) $$,
  '22023', null, 'nor delete her budget');

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select lives_ok($$ select public.delete_budget((select budget_id from public.budgets where category_id is null)) $$,
  'Alice deletes her total budget');

reset role;
select * from finish();
rollback;
