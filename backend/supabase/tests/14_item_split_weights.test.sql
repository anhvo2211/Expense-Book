-- Items split by quantity or by amount: stored as input in item_splits.share,
-- turned into rounded expense_splits, and the same in the preview.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users (id, email) values ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select set_config('test.me', 'aaaaaaaa-0000-0000-0000-000000000001', true);
select set_config('test.bob', public.add_guest('Bob')::text, true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 500);
set local role authenticated;

-- 3 beers at 6.00: Alice had 2, Bob 1. Fries 9.00: Alice 3.00, Bob 6.00. Tax 1.80.
select set_config('test.items', jsonb_build_array(
  jsonb_build_object('name', 'Beer', 'quantity', 3, 'unit_price', 6.00, 'split_by', 'quantity',
    'shared_with', jsonb_build_array(jsonb_build_object('user_id', current_setting('test.me'), 'share', 2),
                                     jsonb_build_object('user_id', current_setting('test.bob'), 'share', 1))),
  jsonb_build_object('name', 'Fries', 'quantity', 1, 'unit_price', 9.00, 'split_by', 'amount',
    'shared_with', jsonb_build_array(jsonb_build_object('user_id', current_setting('test.me'), 'share', 3.00),
                                     jsonb_build_object('user_id', current_setting('test.bob'), 'share', 6.00))),
  jsonb_build_object('name', 'Water', 'unit_price', 1.00, 'shared_with', jsonb_build_array(current_setting('test.me'))))::text, true);

select results_eq(
  format($$ select user_id::text, share from public.preview_expense_shares(29.80, %L) order by share $$, current_setting('test.items')),
  format($$ values (%L, 12.77::numeric), (%L, 17.03) $$, current_setting('test.bob'), current_setting('test.me')),
  'preview: Bob 6 + 6 of 28 items, Alice 12 + 3 + 1, tax in proportion');

select lives_ok(format($$ select set_config('test.txn', public.create_expense('2026-12-05', %L,
  (select account_id from public.accounts where name = 'Debit'), p_tax => 1.80, p_total => 29.80,
  p_items => %L)::text, true) $$, current_setting('test.me'), current_setting('test.items')),
  'create an expense with quantity and amount splits');
set constraints all immediate;
set constraints all deferred;

select results_eq(
  $$ select user_id::text, share_amount, split_method::text from public.expense_splits
     where transaction_id = current_setting('test.txn')::bigint order by share_amount $$,
  format($$ values (%L, 12.77::numeric, 'by_item'), (%L, 17.03, 'by_item') $$, current_setting('test.bob'), current_setting('test.me')),
  'saved shares match the preview and add up to the total');
select results_eq(
  $$ select i.name, i.split_by::text, s.share from public.transaction_items i join public.item_splits s using (item_id)
     where i.transaction_id = current_setting('test.txn')::bigint order by i.position, s.share $$,
  $$ values ('Beer', 'quantity', 1.000::numeric), ('Beer', 'quantity', 2.000), ('Fries', 'amount', 3.000), ('Fries', 'amount', 6.000),
            ('Water', 'equal', null) $$,
  'what each person entered is kept as the input');

-- Bad input ---------------------------------------------------------------------------------
create function pg_temp.try(p_item jsonb) returns setof numeric language sql as $$
  select share from public.preview_expense_shares(
    round(coalesce((p_item ->> 'quantity')::numeric, 1) * (p_item ->> 'unit_price')::numeric, 2), jsonb_build_array(p_item)) $$;

select throws_ok(format($$ select pg_temp.try('{"name":"Beer","quantity":3,"unit_price":6,"split_by":"quantity","shared_with":[{"user_id":"%s","share":2}]}') $$,
  current_setting('test.me')), '22023', null, 'quantities must add up to the item''s quantity');
select throws_ok(format($$ select pg_temp.try('{"name":"Fries","unit_price":9,"split_by":"amount","shared_with":[{"user_id":"%s","share":3},{"user_id":"%s","share":5}]}') $$,
  current_setting('test.me'), current_setting('test.bob')), '22023', null, 'amounts must add up to the item''s price');
select throws_ok(format($$ select pg_temp.try('{"name":"Fries","unit_price":9,"split_by":"amount","shared_with":[{"user_id":"%s","share":9},{"user_id":"%s","share":0}]}') $$,
  current_setting('test.me'), current_setting('test.bob')), '22023', null, 'every share is greater than 0');
select throws_ok(format($$ select pg_temp.try('{"name":"Fries","unit_price":9,"split_by":"amount","shared_with":[{"user_id":"%s","share":4.555},{"user_id":"%s","share":4.445}]}') $$,
  current_setting('test.me'), current_setting('test.bob')), '22023', null, 'amounts have at most 2 decimals');
select throws_ok(format($$ select pg_temp.try('{"name":"Beer","quantity":3,"unit_price":6,"split_by":"quantity","shared_with":[{"user_id":"%s","share":2},{"user_id":"%s","share":1}]}') $$,
  current_setting('test.me'), current_setting('test.me')), '22023', null, 'the same person cannot be listed twice');
select throws_ok(format($$ select pg_temp.try('{"name":"Beer","unit_price":6,"split_by":"weird","shared_with":["%s"]}') $$,
  current_setting('test.me')), '22023', null, 'split_by is equal, quantity or amount');
select throws_ok(format($$ select pg_temp.try('{"name":"Beer","quantity":3,"unit_price":6,"split_by":"quantity","shared_with":["%s"]}') $$,
  current_setting('test.me')), '22023', null, 'a quantity split needs a share for each person');
select throws_ok($$ select pg_temp.try('{"name":"Beer","unit_price":6,"shared_with":[]}') $$,
  '22023', null, 'an item needs at least one person');

-- the same checks guard create_expense
select throws_ok(format($$ select public.create_expense('2026-12-05', %L,
  (select account_id from public.accounts where name = 'Debit'), p_total => 18.00,
  p_items => '[{"name":"Beer","quantity":3,"unit_price":6,"split_by":"quantity","shared_with":[{"user_id":"%s","share":1}]}]') $$,
  current_setting('test.me'), current_setting('test.me')), '22023', null, 'create_expense rejects quantities that do not add up');

reset role;
select * from finish();
rollback;
