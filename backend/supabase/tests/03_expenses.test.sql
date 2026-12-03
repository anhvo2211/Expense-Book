-- Expenses: create_expense / update_expense / delete_expense, share rounding and the invariants.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'bob@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');

-- Alice and Bob are friends; Carol is Alice's guest; Eve is a stranger.
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-000000000002"}', true);
select public.send_friend_request('alice@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select public.respond_friend_request('bbbbbbbb-0000-0000-0000-000000000002', true);
select set_config('test.carol', public.add_guest('Carol')::text, true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where name = 'Debit Card'), 1000);
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select public.create_wallet('Eve Cash', (select account_type_id from public.account_types where name = 'Cash'), 50);
set constraints all immediate;
set constraints all deferred;

-- largest_remainder ---------------------------------------------------------------
select results_eq(
  $$ select share from private.largest_remainder(10.00,
       array['00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c']::uuid[],
       array[1, 1, 1]::numeric[]) order by user_id $$,
  $$ values (3.34::numeric), (3.33), (3.33) $$,
  'largest remainder: $10 three ways is 3.34 + 3.33 + 3.33');
select is(
  (select sum(share) from private.largest_remainder(0.05, array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()], array[1, 1, 1]::numeric[])),
  0.05::numeric, 'shares always sum to the total');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);

-- The worked example from design.md section 4 ---------------------------------------
select lives_ok($$
  select set_config('test.tj', public.create_expense(
    current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'),
    '{"name": "TRADER JOE''S #552"}',
    (select category_id from public.categories where name = 'Groceries'),
    20.00, 1.60, 0, 21.60,
    jsonb_build_array(
      jsonb_build_object('name', 'Milk',    'unit_price', 4.00, 'shared_with', jsonb_build_array('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', current_setting('test.carol'))),
      jsonb_build_object('name', 'Bananas', 'quantity', 5, 'unit_price', 0.40, 'ocr_confidence', 84, 'shared_with', jsonb_build_array('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', current_setting('test.carol'))),
      jsonb_build_object('name', 'Shampoo', 'unit_price', 9.00, 'shared_with', jsonb_build_array('aaaaaaaa-0000-0000-0000-000000000001')),
      jsonb_build_object('name', 'Chips',   'unit_price', 5.00, 'shared_with', jsonb_build_array('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002'))),
    null, null)::text, true) $$,
  'create_expense with items');
set constraints all immediate;
set constraints all deferred;

select is((select share_amount from public.expense_splits where transaction_id = current_setting('test.tj')::bigint and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 14.58::numeric, 'Alice''s share is 14.58');
select is((select share_amount from public.expense_splits where transaction_id = current_setting('test.tj')::bigint and user_id = 'bbbbbbbb-0000-0000-0000-000000000002'), 4.86::numeric, 'Bob''s share is 4.86');
select is((select share_amount from public.expense_splits where transaction_id = current_setting('test.tj')::bigint and user_id = current_setting('test.carol')::uuid), 2.16::numeric, 'Carol''s share is 2.16');
select is((select count(*)::int from public.item_splits s join public.transaction_items i using (item_id) where i.transaction_id = current_setting('test.tj')::bigint), 9, '9 item_splits rows');
select is((select balance from public.v_account_balances where name = 'Debit'), 978.40::numeric, 'payer''s wallet is debited the full total');
select is((select source::text from public.transaction_items where transaction_id = current_setting('test.tj')::bigint and name = 'Bananas'), 'ocr', 'items with a confidence are marked ocr');
select is((select normalized_name from public.merchants), 'trader joe''s', 'merchant name is normalized');
select is((select amount from public.v_my_balances where other_user = 'bbbbbbbb-0000-0000-0000-000000000002'), 4.86::numeric, 'Bob owes Alice 4.86');

-- Equal split with rounding ------------------------------------------------------------
select lives_ok($$
  select set_config('test.pizza', public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, 10.00, '[]',
    array['aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', current_setting('test.carol')]::uuid[],
    null)::text, true) $$, 'equal split');
set constraints all immediate;
set constraints all deferred;
select is((select sum(share_amount) from public.expense_splits where transaction_id = current_setting('test.pizza')::bigint), 10.00::numeric, 'equal split sums to the total');
select is((select max(share_amount) - min(share_amount) from public.expense_splits where transaction_id = current_setting('test.pizza')::bigint), 0.01::numeric, 'the extra cent goes to one person');

-- A friend paid: no ledger entries, Alice owes Bob ------------------------------------
select lives_ok($$
  select set_config('test.bobpaid', public.create_expense(current_date, 'bbbbbbbb-0000-0000-0000-000000000002', null, null, null,
    null, 0, 0, 30.00, '[]', array['aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002']::uuid[], null)::text, true) $$,
  'record an expense a friend paid');
set constraints all immediate;
set constraints all deferred;
reset role;
select is((select count(*)::int from public.ledger_entries where transaction_id = current_setting('test.bobpaid')::bigint), 0, 'no money moves when a friend paid');
set local role authenticated;

-- Input validation ------------------------------------------------------------------------
select throws_ok($$ select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, 10.00, '[]',
    array['eeeeeeee-0000-0000-0000-000000000005']::uuid[], null) $$,
  '22023', null, 'cannot split with a stranger');
select throws_ok($$ select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, 20.00, 1.00, 0, 22.00, '[]', null, null) $$,
  '22023', null, 'subtotal + tax + tip must equal total');
select throws_ok($$ select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, 10.00,
    '[{"name":"A","unit_price":4.00,"shared_with":["aaaaaaaa-0000-0000-0000-000000000001"]}]', null, null) $$,
  '22023', null, 'items must add up to the subtotal implied by the total');
select throws_ok($$ select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, -1, '[]', null, null) $$,
  '22023', null, 'total must be positive');
select throws_ok($$ select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, 5,
    '[{"name":"A","unit_price":5.00,"shared_with":[]}]', null, null) $$,
  '22023', null, 'every item needs at least one person');
select throws_ok($$ select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001', null, null, null, null, 0, 0, 5, '[]', null, null) $$,
  '22023', null, 'the payer''s wallet is required');
select throws_ok($$ select public.create_expense(current_date, 'bbbbbbbb-0000-0000-0000-000000000002', null, null, null, null, 0, 0, 5, '[]',
    array['bbbbbbbb-0000-0000-0000-000000000002']::uuid[], null) $$,
  '22023', null, 'caller must be the payer or in the split');

select throws_ok($$ select public.create_expense(p_occurred_on => current_date, p_paid_by => 'aaaaaaaa-0000-0000-0000-000000000001',
    p_account_id => (select account_id from public.accounts where name = 'Debit')) $$,
  '22023', null, 'total is required even though the argument has a default');

-- Eve cannot spend from Alice's wallet or edit Alice's expense
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
reset role;
select set_config('test.alice_debit', (select account_id::text from public.accounts where name = 'Debit'), true);
set local role authenticated;
select throws_ok($$ select public.create_expense(current_date, 'eeeeeeee-0000-0000-0000-000000000005',
    current_setting('test.alice_debit')::bigint, null, null, null, 0, 0, 5, '[]', null, null) $$,
  '42501', null, 'cannot pay from another user''s wallet');
select throws_ok($$ select public.delete_expense(current_setting('test.tj')::bigint) $$,
  '42501', null, 'only the creator can delete an expense');

-- update_expense and delete_expense ----------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select lives_ok($$ select public.update_expense(current_setting('test.pizza')::bigint, current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, 12.00, '[]',
    array['aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002']::uuid[], null) $$,
  'update an expense');
set constraints all immediate;
set constraints all deferred;
select is((select array_agg(share_amount) from public.expense_splits where transaction_id = current_setting('test.pizza')::bigint), array[6.00, 6.00]::numeric[], 'update rewrites the splits');
select lives_ok($$ select public.delete_expense(current_setting('test.pizza')::bigint) $$, 'delete an expense');

-- Invariant triggers catch direct writes that bypass the RPCs ------------------------------
reset role;
select throws_ok($$
  with t as (insert into public.transactions (txn_type, paid_by, created_by, occurred_on, total_amount)
             values ('transfer', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', current_date, 5)
             returning transaction_id)
  insert into public.ledger_entries (transaction_id, account_id, amount)
  select transaction_id, (select account_id from public.accounts where name = 'Debit'), -5 from t;
  set constraints all immediate $$,
  '23514', null, 'an unbalanced ledger is rejected');

select throws_ok($$
  update public.expense_splits set share_amount = share_amount + 1
  where transaction_id = current_setting('test.tj')::bigint and user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
  set constraints all immediate $$,
  '23514', null, 'splits that do not sum to the total are rejected');

select * from finish();
rollback;
