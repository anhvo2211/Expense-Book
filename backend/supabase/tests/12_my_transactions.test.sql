-- v_my_transactions: every transaction type the caller is part of, with the
-- caller's accounts, and nothing of anybody else's.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select set_config('test.guest', public.add_guest('Carol')::text, true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 500, p_occurred_on => '2026-12-01');
select public.create_wallet('Visa', (select account_type_id from public.account_types where user_id is null and name = 'Credit Card'), 100, p_occurred_on => '2026-12-01');
select public.create_expense('2026-12-03', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), p_total => 10.00,
  p_merchant => '{"name": "Pho Hoa"}',
  p_split_with => array['aaaaaaaa-0000-0000-0000-000000000001', current_setting('test.guest')]::uuid[]);
select public.create_transfer((select account_id from public.accounts where name = 'Debit' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  (select account_id from public.accounts where name = 'Visa' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 60, '2026-12-05');
-- Eve has her own expense on the same day
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select public.create_wallet('Eve Cash', (select account_type_id from public.account_types where user_id is null and name = 'Cash'), 50, p_occurred_on => '2026-12-01');
select public.create_expense('2026-12-03', 'eeeeeeee-0000-0000-0000-000000000005',
  (select account_id from public.accounts where name = 'Eve Cash'), p_total => 4.00);
set constraints all immediate;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select results_eq(
  $$ select occurred_on::text, txn_type::text, coalesce(place_names, description), my_amount, account_names
     from public.v_my_transactions order by occurred_on, transaction_id $$,
  $$ values ('2026-12-01', 'opening',  'Opening balance', 500.00::numeric, 'Debit'),
            ('2026-12-01', 'opening',  'Opening balance', -100.00, 'Visa'),
            ('2026-12-03', 'expense',  'Pho Hoa', 5.00, 'Debit'),
            ('2026-12-05', 'transfer', null, 60.00, 'Debit → Visa') $$,
  'every type: my share of an expense, the amount of a transfer, the net of the rest');
select is((select people_count from public.v_my_transactions where txn_type = 'expense'), 2, 'people on a shared expense');
select ok((select i_paid from public.v_my_transactions where txn_type = 'expense'), 'i_paid is set');

select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select is((select count(*)::int from public.v_my_transactions where account_names like '%Debit%' or account_names like '%Visa%'), 0,
  'another user sees none of Alice''s transactions');
select is((select count(*)::int from public.v_my_transactions), 2, 'only her own opening and expense');

reset role;
set local role anon;
select throws_ok($$ select * from public.v_my_transactions $$, '42501', null, 'anon cannot read the view');

reset role;
select * from finish();
rollback;
