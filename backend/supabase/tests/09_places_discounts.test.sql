-- Expenses at several places, and per-item discounts.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'bob@test.dev');
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-000000000002"}', true);
select public.send_friend_request('alice@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select public.respond_friend_request('bbbbbbbb-0000-0000-0000-000000000002', true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 500);
set constraints all immediate;
set constraints all deferred;

set local role authenticated;

-- Places ------------------------------------------------------------------------------
select lives_ok($$
  select set_config('test.errand', public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'),
    '[{"name": "Walgreens"}, {"name": "Green Apple Books", "address": "506 Clement St"}, {"name": "  "}, {"name": "walgreens"}]',
    p_total => 30.00)::text, true) $$,
  'an expense with several places');
set constraints all immediate;
set constraints all deferred;
select results_eq(
  $$ select m.name from public.transaction_places tp join public.merchants m using (merchant_id)
     where tp.transaction_id = current_setting('test.errand')::bigint order by tp.position $$,
  $$ values ('Walgreens'), ('Green Apple Books') $$,
  'places keep their order; blanks are skipped and the same place counts once');
select is((select place_names from public.v_my_expenses where transaction_id = current_setting('test.errand')::bigint),
  'Walgreens, Green Apple Books', 'the expense view lists every place');

select lives_ok($$
  select set_config('test.one', public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), '{"name": "Cafe Roma"}', p_total => 4.00)::text, true) $$,
  'a single place object is still accepted');
set constraints all immediate;
set constraints all deferred;
select is((select place_names from public.v_my_expenses where transaction_id = current_setting('test.one')::bigint),
  'Cafe Roma', 'one place');

select lives_ok($$
  select public.update_expense(current_setting('test.errand')::bigint, current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), '[{"name": "Target"}]', p_total => 30.00) $$,
  'update_expense replaces the places');
set constraints all immediate;
set constraints all deferred;
select is((select place_names from public.v_my_expenses where transaction_id = current_setting('test.errand')::bigint),
  'Target', 'old places are gone');

select throws_ok($$
  select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), '"Walgreens"', p_total => 1.00) $$,
  '22023', null, 'a place must be an object');
select throws_ok($$
  select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'),
    (select jsonb_agg(jsonb_build_object('name', 'Shop ' || g)) from generate_series(1, 11) g), p_total => 1.00) $$,
  '22023', null, 'at most 10 places');

-- Discounts ---------------------------------------------------------------------------
-- Chips 5.00 with 1.00 off are shared by Alice and Bob; Shampoo 9.00 is Alice's.
select lives_ok($$
  select set_config('test.disc', public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, 13.00, 0, 0, 13.00,
    jsonb_build_array(
      jsonb_build_object('name', 'Chips',   'unit_price', 5.00, 'discount', 1.00,
                         'shared_with', jsonb_build_array('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002')),
      jsonb_build_object('name', 'Shampoo', 'unit_price', 9.00,
                         'shared_with', jsonb_build_array('aaaaaaaa-0000-0000-0000-000000000001')))
  )::text, true) $$,
  'an item with a discount');
set constraints all immediate;
set constraints all deferred;
select results_eq(
  $$ select name, unit_price, discount_amount, line_total from public.transaction_items
     where transaction_id = current_setting('test.disc')::bigint order by position $$,
  $$ values ('Chips', 5.00::numeric, 1.00::numeric, 4.00::numeric), ('Shampoo', 9.00, 0.00, 9.00) $$,
  'the printed price is kept and line_total is net of the discount');
select is((select share_amount from public.expense_splits
           where transaction_id = current_setting('test.disc')::bigint and user_id = 'bbbbbbbb-0000-0000-0000-000000000002'),
  2.00::numeric, 'whoever shares the item shares its discount');
select results_eq(
  $$ select share from public.preview_expense_shares(13.00, jsonb_build_array(
       jsonb_build_object('unit_price', 5.00, 'discount', 1.00,
                          'shared_with', jsonb_build_array('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002')),
       jsonb_build_object('unit_price', 9.00, 'shared_with', jsonb_build_array('aaaaaaaa-0000-0000-0000-000000000001'))))
     order by user_id $$,
  $$ values (11.00::numeric), (2.00) $$,
  'the preview applies discounts the same way');

select throws_ok($$
  select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, 14.00, 0, 0, 14.00,
    '[{"name": "Chips", "unit_price": 5.00, "discount": 1.00, "shared_with": ["aaaaaaaa-0000-0000-0000-000000000001"]},
      {"name": "Soap",  "unit_price": 9.00, "shared_with": ["aaaaaaaa-0000-0000-0000-000000000001"]}]') $$,
  '22023', null, 'items net of discounts must match the subtotal');
select throws_ok($$
  select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, 1.00,
    '[{"name": "Chips", "unit_price": 5.00, "discount": 6.00, "shared_with": ["aaaaaaaa-0000-0000-0000-000000000001"]}]') $$,
  '22023', null, 'a discount cannot exceed the item price');
select throws_ok($$
  select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, 6.00,
    '[{"name": "Chips", "unit_price": 5.00, "discount": -1.00, "shared_with": ["aaaaaaaa-0000-0000-0000-000000000001"]}]') $$,
  '22023', null, 'a discount cannot be negative');
select throws_ok($$
  select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, 4.00,
    '[{"name": "Chips", "unit_price": 5.00, "discount": "1", "shared_with": ["aaaaaaaa-0000-0000-0000-000000000001"]}]') $$,
  '22023', null, 'a discount must be a number');

reset role;
select * from finish();
rollback;
