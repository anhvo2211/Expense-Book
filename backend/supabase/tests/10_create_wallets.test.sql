-- First-run setup: create_wallets creates every account, or none.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');
select set_config('test.cash', (select account_type_id::text from public.account_types where user_id is null and name = 'Cash'), true);
select set_config('test.card', (select account_type_id::text from public.account_types where user_id is null and name = 'Credit Card'), true);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select is((select count(*)::int from public.accounts), 0, 'a new user has no accounts (so the app shows setup)');

select lives_ok(format($$
  select set_config('test.ids', public.create_wallets(jsonb_build_array(
    jsonb_build_object('name', 'Wallet', 'account_type_id', %1$s, 'opening_balance', 40.50),
    jsonb_build_object('name', 'Visa',   'account_type_id', %2$s, 'opening_balance', 120, 'credit_limit', 1000),
    jsonb_build_object('name', 'Spare',  'account_type_id', %1$s)), '2026-12-01')::text, true) $$,
  current_setting('test.cash'), current_setting('test.card')),
  'create several accounts at once');
set constraints all immediate;
set constraints all deferred;

select is(cardinality(current_setting('test.ids')::bigint[]), 3, 'returns one id per account');
select results_eq(
  $$ select name, balance, is_default from public.v_account_balances order by name $$,
  $$ values ('Spare', 0.00::numeric, false), ('Visa', -120.00, false), ('Wallet', 40.50, true) $$,
  'opening balances are signed by nature and the first asset is the default');
select is((select sum(amount) from public.ledger_entries), 40.50 - 120.00, 'opening entries are written');

-- All or nothing ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select throws_ok(format($$
  select public.create_wallets(jsonb_build_array(
    jsonb_build_object('name', 'Good', 'account_type_id', %1$s, 'opening_balance', 10),
    jsonb_build_object('name', 'Bad',  'account_type_id', %1$s, 'opening_balance', -5))) $$,
  current_setting('test.cash')),
  '22023', null, 'a negative balance is rejected');
select is((select count(*)::int from public.accounts), 0, 'and no account from that call is kept');
select throws_ok($$ select public.create_wallets('[]') $$, '22023', null, 'at least one account');
select throws_ok($$ select public.create_wallets('[{"name": "X"}]') $$, '22023', null, 'each account needs a type');

reset role;
set local role anon;
select throws_ok($$ select public.create_wallets('[]') $$, '42501', null, 'anon cannot call create_wallets');

reset role;
select * from finish();
rollback;
