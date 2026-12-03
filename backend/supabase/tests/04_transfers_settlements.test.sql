-- Transfers and settle_up.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'bob@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');

select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-000000000002"}', true);
select public.send_friend_request('alice@test.dev');
select public.create_wallet('Bob Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 100);
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select public.respond_friend_request('bbbbbbbb-0000-0000-0000-000000000002', true);
select set_config('test.carol', public.add_guest('Carol')::text, true);
select public.create_wallet('A Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 1000);
select public.create_wallet('A Visa',  (select account_type_id from public.account_types where user_id is null and name = 'Credit Card'), 300, 1500);
select public.create_wallet('A Euro',  (select account_type_id from public.account_types where user_id is null and name = 'Cash'), 10, null, 'EUR');
-- Alice pays 30 for herself, Bob and Carol: each owes her 10
select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'A Debit'), null, null, null, 0, 0, 30.00, '[]',
  array['aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', current_setting('test.carol')]::uuid[], null);
set constraints all immediate;
set constraints all deferred;

set local role authenticated;

-- create_transfer ---------------------------------------------------------------------
select lives_ok($$ select public.create_transfer(
    (select account_id from public.accounts where name = 'A Debit'),
    (select account_id from public.accounts where name = 'A Visa'), 300.00, current_date, 'pay the card') $$,
  'pay the credit card bill');
set constraints all immediate;
set constraints all deferred;
select is((select balance from public.v_account_balances where name = 'A Debit'), 670.00::numeric, 'debit went down');
select is((select balance from public.v_account_balances where name = 'A Visa'), 0.00::numeric, 'card is paid off');
select is((select month_spending from public.get_home_summary(current_date)), 10.00::numeric, 'a transfer is not spending');
select is((select net_worth from public.get_home_summary(current_date)), 690.00::numeric,
  'net worth = 670 USD + 0 card + 20 owed to me; EUR cash is not mixed in');

select throws_ok($$ select public.create_transfer(
    (select account_id from public.accounts where name = 'A Debit'),
    (select account_id from public.accounts where name = 'A Debit'), 1) $$, '22023', null, 'same account twice');
select throws_ok($$ select public.create_transfer(
    (select account_id from public.accounts where name = 'A Debit'),
    (select account_id from public.accounts where name = 'A Euro'), 1) $$, '22023', null, 'currencies must match');
select throws_ok($$ select public.create_transfer(
    (select account_id from public.accounts where name = 'A Debit'),
    (select account_id from public.accounts where name = 'A Visa'), 0) $$, '22023', null, 'amount must be positive');
reset role;
select set_config('test.bob_debit', (select account_id::text from public.accounts where name = 'Bob Debit'), true);
set local role authenticated;
select throws_ok($$ select public.create_transfer(
    current_setting('test.bob_debit')::bigint,
    (select account_id from public.accounts where name = 'A Debit'), 5) $$, '42501', null, 'cannot move money out of someone else''s account');

-- settle_up -------------------------------------------------------------------------------
-- Alice records Bob paying her 4: it lands in her Debit and leaves Bob's default wallet
select lives_ok($$ select public.settle_up('bbbbbbbb-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 4.00,
    (select account_id from public.accounts where name = 'A Debit')) $$, 'record a friend''s payment');
set constraints all immediate;
set constraints all deferred;
select is((select amount from public.v_my_balances where other_user = 'bbbbbbbb-0000-0000-0000-000000000002'), 6.00::numeric, 'Bob now owes 6');
select is((select balance from public.v_account_balances where name = 'A Debit'), 674.00::numeric, 'payment landed in Alice''s wallet');
select is((select count(*)::int from public.settlements), 1, 'settlement row recorded');

select throws_ok($$ select public.settle_up('bbbbbbbb-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 6.01,
    (select account_id from public.accounts where name = 'A Debit')) $$, '22023', null, 'cannot settle more than is owed');
select throws_ok($$ select public.settle_up('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 1.00,
    (select account_id from public.accounts where name = 'A Debit')) $$, '22023', null, 'cannot pay someone you do not owe');
select throws_ok($$ select public.settle_up('aaaaaaaa-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-000000000005', 1.00,
    (select account_id from public.accounts where name = 'A Debit')) $$, '22023', null, 'cannot settle with a stranger');

-- Carol (guest) pays Alice back in cash: her side is the External account
select lives_ok($$ select public.settle_up(current_setting('test.carol')::uuid, 'aaaaaaaa-0000-0000-0000-000000000001', 10.00,
    (select account_id from public.accounts where name = 'A Debit')) $$, 'settle with a guest');
set constraints all immediate;
set constraints all deferred;
select is((select count(*)::int from public.v_my_balances where other_user = current_setting('test.carol')::uuid), 0, 'Carol is all square');

-- Bob sees his side
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-000000000002"}', true);
select is((select amount from public.v_my_balances where other_user = 'aaaaaaaa-0000-0000-0000-000000000001'), -6.00::numeric, 'Bob sees he owes Alice 6');
select is((select balance from public.v_account_balances where name = 'Bob Debit'), 96.00::numeric, 'the payment left Bob''s default wallet');
select is((select count(*)::int from public.settlements), 1, 'Bob can read the settlement he is part of');

reset role;
select * from finish();
rollback;
