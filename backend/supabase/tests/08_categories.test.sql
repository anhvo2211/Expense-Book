-- Categories: each user owns a flat default list and can add, rename and delete any of them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');

-- Sign-up seeds the defaults ----------------------------------------------------------
select results_eq(
  $$ select name from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and kind = 'expense' order by name $$,
  $$ values ('Bills'), ('Entertainment'), ('Food'), ('Health'), ('Other'), ('Shopping'), ('Transport'), ('Travel') $$,
  'a new user gets the default expense categories');
select is((select count(*)::int from public.categories where user_id is null), 0, 'there are no shared built-in categories');
select hasnt_column('public', 'categories', 'parent_id', 'categories are flat: no subcategories');
select is((select count(*)::int from public.categories c join public.profiles p using (user_id) where p.is_guest), 0, 'guests get no categories');

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 100);
select set_config('test.food', (select category_id::text from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and name = 'Food'), true);
select set_config('test.lunch', public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit'), p_category_id => current_setting('test.food')::bigint,
  p_total => 12.00)::text, true);
set constraints all immediate;

-- Alice manages her own list -------------------------------------------------------------
set local role authenticated;
select lives_ok(
  $$ insert into public.categories (user_id, name, icon) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Pets', 'paw') $$,
  'a user adds a category');
select throws_ok(
  $$ insert into public.categories (user_id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'pets') $$,
  '23505', null, 'names are unique per user, ignoring case');
select lives_ok(
  $$ update public.categories set name = 'Eating out' where category_id = current_setting('test.food')::bigint $$,
  'a user renames a default category');
select lives_ok(
  $$ delete from public.categories where category_id = current_setting('test.food')::bigint $$,
  'a user deletes a default category that an expense uses');
select is(
  (select category_id from public.transactions where transaction_id = current_setting('test.lunch')::bigint),
  null, 'the expense becomes uncategorized');

-- Eve cannot touch Alice's list ------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select is((select count(*)::int from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 0,
  'Eve cannot read Alice''s categories');
select throws_ok(
  $$ insert into public.categories (user_id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Spam') $$,
  '42501', null, 'Eve cannot add a category for Alice');
delete from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
reset role;
select is((select count(*)::int from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and kind = 'expense'), 8,
  'Eve''s delete removed none of Alice''s categories');

-- Nor put one on an expense ----------------------------------------------------------------
select public.create_wallet('Eve Cash', (select account_type_id from public.account_types where user_id is null and name = 'Cash'), 50);
select set_config('test.alice_cat', (select min(category_id)::text from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), true);
set constraints all deferred;
set local role authenticated;
select throws_ok(
  $$ select public.create_expense(current_date, 'eeeeeeee-0000-0000-0000-000000000005',
       (select account_id from public.accounts where name = 'Eve Cash'),
       p_category_id => current_setting('test.alice_cat')::bigint,
       p_total => 5.00) $$,
  '22023', null, 'create_expense rejects another user''s category');
select throws_ok(
  $$ select public.create_expense(current_date, 'eeeeeeee-0000-0000-0000-000000000005',
       (select account_id from public.accounts where name = 'Eve Cash'),
       p_category_id => (select category_id from public.categories where user_id = 'eeeeeeee-0000-0000-0000-000000000005' and name = 'Food'),
       p_total => -5.00) $$,
  '22023', null, 'and still validates the rest of its input');

reset role;
select * from finish();
rollback;
