-- Account types and wallets: create_account_type, create_wallet, set_default_account, archive_account.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);

-- create_account_type -----------------------------------------------------------
select lives_ok($$ select public.create_account_type('Gift Card', 'asset') $$, 'custom asset type');
select throws_ok($$ select public.create_account_type('gift card', 'liability') $$, '22023', null,
  'type names are unique per user, case-insensitively');
select throws_ok($$ select public.create_account_type('Cash', 'asset') $$, '22023', null,
  'cannot shadow a built-in type');
select throws_ok($$ select public.create_account_type('  ', 'asset') $$, '22023', null, 'name is required');

-- create_wallet -----------------------------------------------------------------
select lives_ok($$ select public.create_wallet('Debit', (select account_type_id from public.account_types where name = 'Debit Card'), 1000) $$,
  'asset wallet with opening balance');
select is((select balance from public.v_account_balances where name = 'Debit'), 1000.00::numeric, 'asset opening balance is positive');
select ok((select is_default from public.accounts where name = 'Debit'), 'first asset wallet becomes the default');

select lives_ok($$ select public.create_wallet('Visa', (select account_type_id from public.account_types where name = 'Credit Card'), 300, 1500) $$,
  'credit card with amount owed and limit');
select is((select balance from public.v_account_balances where name = 'Visa'), -300.00::numeric, 'liability opening is stored negative');
select is((select display_amount from public.v_account_balances where name = 'Visa'), 300.00::numeric, 'liability displays as amount owed');
select is((select available_credit from public.v_account_balances where name = 'Visa'), 1200.00::numeric, 'available credit = limit + balance');
select ok(not (select is_default from public.accounts where name = 'Visa'), 'a liability never becomes the default');

select throws_ok($$ select public.create_wallet('Bad', (select account_type_id from public.account_types where name = 'Cash'), 0, 500) $$,
  '22023', null, 'credit limit only on liabilities');
select throws_ok($$ select public.create_wallet('Neg', (select account_type_id from public.account_types where name = 'Cash'), -5) $$,
  '22023', null, 'opening balance cannot be negative');
select throws_ok($$ select public.create_wallet('Frac', (select account_type_id from public.account_types where name = 'Cash'), 1.005) $$,
  '22023', null, 'money has at most 2 decimals');
select throws_ok($$ select public.create_wallet('debit', (select account_type_id from public.account_types where name = 'Cash')) $$,
  '22023', null, 'account names are unique per user');

-- Eve cannot use Alice's custom type
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
reset role;
select set_config('test.gift_type', (select account_type_id::text from public.account_types where name = 'Gift Card' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), true);
set local role authenticated;
select throws_ok($$ select public.create_wallet('Stolen', current_setting('test.gift_type')::bigint) $$,
  '22023', null, 'cannot use another user''s custom type');

-- set_default_account and archive_account ---------------------------------------
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select throws_ok($$ select public.set_default_account((select account_id from public.accounts where name = 'Visa')) $$,
  '22023', null, 'default wallet must be an asset');
select throws_ok($$ select public.archive_account((select account_id from public.accounts where name = 'Debit')) $$,
  '22023', null, 'cannot archive an account with a balance');
select lives_ok($$ select public.create_wallet('Empty', (select account_type_id from public.account_types where name = 'Cash')) $$,
  'wallet with zero opening has no opening transaction');
select lives_ok($$ select public.archive_account((select account_id from public.accounts where name = 'Empty')) $$,
  'archive at zero balance');

-- unauthenticated ----------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
select throws_ok($$ select public.create_wallet('X', 1) $$, '42501', null, 'requires a signed-in user');

reset role;
select * from finish();
rollback;
