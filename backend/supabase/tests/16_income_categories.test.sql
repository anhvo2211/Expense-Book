-- Income categories: seeded per user, used by create_income, kept apart from
-- expense categories, and private to their owner.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 100);

set local role authenticated;
select ok((select count(*) from public.categories where kind = 'income') >= 5, 'a new user gets default income categories');
select is((select count(*)::int from public.categories where lower(name) = 'other'), 2, '"Other" exists once per kind');

select lives_ok($$ insert into public.categories (user_id, name, kind)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'Tutoring', 'income') $$, 'the user adds an income category');
select set_config('test.tut', (select category_id::text from public.categories where name = 'Tutoring'), true);

select lives_ok($$ select set_config('test.inc', public.create_income(
  (select account_id from public.accounts where name = 'Debit'), 40, '2026-12-05',
  p_category_id => (select category_id from public.categories where name = 'Tutoring'))::text, true) $$,
  'income can be filed under an income category');
set constraints all immediate;
set constraints all deferred;
select results_eq($$ select category_name, my_amount from public.v_my_transactions where transaction_id = current_setting('test.inc')::bigint $$,
  $$ values ('Tutoring', 40.00::numeric) $$, 'the category shows on the transaction');

select throws_ok($$ select public.create_income((select account_id from public.accounts where name = 'Debit'), 5,
  p_category_id => (select category_id from public.categories where name = 'Food')) $$,
  '22023', null, 'income cannot use an expense category');
select throws_ok($$ select public.create_expense('2026-12-05', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit'), p_total => 5,
  p_category_id => (select category_id from public.categories where name = 'Salary')) $$,
  '22023', null, 'an expense cannot use an income category');

-- Eve
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select public.create_wallet('Eve Cash', (select account_type_id from public.account_types where user_id is null and name = 'Cash'), 10);
select is((select count(*)::int from public.categories where name = 'Tutoring'), 0, 'Eve cannot see Alice''s income category');
select throws_ok($$ select public.create_income((select account_id from public.accounts where name = 'Eve Cash'), 5,
  p_category_id => current_setting('test.tut')::bigint) $$, '22023', null, 'nor use it');
select throws_ok($$ insert into public.categories (user_id, name, kind)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'Sneaky', 'income') $$,
  '42501', null, 'nor add one for Alice');

reset role;
select * from finish();
rollback;
