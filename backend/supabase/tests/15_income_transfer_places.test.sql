-- Income, receipts on income and transfers, income on the calendar, and places.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 100, p_occurred_on => '2026-11-01');
select public.create_wallet('Visa', (select account_type_id from public.account_types where user_id is null and name = 'Credit Card'), 50, p_occurred_on => '2026-11-01');
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select public.create_wallet('Eve Cash', (select account_type_id from public.account_types where user_id is null and name = 'Cash'), 10);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
insert into public.attachments (uploaded_by, storage_path, kind, ocr_status) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001/pay.jpg', 'receipt', 'pending'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001/bill.jpg', 'receipt', 'pending');

-- Income -----------------------------------------------------------------------------------
select lives_ok($$ select set_config('test.inc', public.create_income(
  (select account_id from public.accounts where name = 'Debit'), 1200.00, '2026-12-01', 'Salary',
  (select attachment_id from public.attachments where storage_path like '%/pay.jpg'))::text, true) $$,
  'log income into an account, with a pay slip photo');
set constraints all immediate;
set constraints all deferred;
select is((select balance from public.v_account_balances where name = 'Debit'), 1300.00::numeric, 'income raises the balance');
reset role;   -- RLS hides the External account's entry from users; check the whole ledger as the owner
select is((select sum(amount) from public.ledger_entries where transaction_id = current_setting('test.inc')::bigint), 0.00::numeric,
  'the income ledger sums to 0 (the other side is External)');
set local role authenticated;
select is((select transaction_id from public.attachments where storage_path like '%/pay.jpg'), current_setting('test.inc')::bigint,
  'the photo is linked to the income');
select results_eq($$ select txn_type::text, description, my_amount, account_names from public.v_my_transactions
                     where transaction_id = current_setting('test.inc')::bigint $$,
  $$ values ('income', 'Salary', 1200.00::numeric, 'Debit') $$, 'income shows in my transactions with a positive amount');
select is(public.get_month_total('2026-12-01'), 0.00::numeric, 'income is never spending');

select throws_ok($$ select public.create_income((select account_id from public.accounts where name = 'Debit'), 0) $$,
  '22023', null, 'income must be more than 0');
select throws_ok($$ select public.create_income((select account_id from public.accounts where name = 'Debit'), 5,
  p_attachment_id => (select attachment_id from public.attachments where storage_path like '%/pay.jpg')) $$,
  '22023', null, 'a photo already linked cannot be linked again');
select throws_ok($$ select public.create_income(null, 5) $$, '22023', null, 'an account is required');

-- Transfer with a receipt -------------------------------------------------------------------
select lives_ok($$ select set_config('test.tr', public.create_transfer(
  (select account_id from public.accounts where name = 'Debit'), (select account_id from public.accounts where name = 'Visa'),
  50, '2026-12-02', 'Card bill', (select attachment_id from public.attachments where storage_path like '%/bill.jpg'))::text, true) $$,
  'a transfer can carry a receipt photo');
select is((select transaction_id from public.attachments where storage_path like '%/bill.jpg'), current_setting('test.tr')::bigint,
  'the photo is linked to the transfer');

-- Calendar ----------------------------------------------------------------------------------
select public.create_expense('2026-12-01', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit'), p_total => 20.00, p_merchant => '{"name": "Pho Hoa"}');
select public.create_expense('2026-12-03', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit'), p_total => 7.50, p_merchant => '{"name": "pho hoa"}');
set constraints all immediate;
set constraints all deferred;
select results_eq($$ select occurred_on::text, my_spending, my_income from public.get_calendar_month('2026-12-15') $$,
  $$ values ('2026-12-01', 20.00::numeric, 1200.00::numeric), ('2026-12-03', 7.50, 0.00) $$,
  'each day has my spending and my income; transfers are neither');

-- Places ------------------------------------------------------------------------------------
select results_eq($$ select name, visits, my_spent, last_visit::text from public.v_my_places $$,
  $$ values ('Pho Hoa', 2, 27.50::numeric, '2026-12-03') $$, 'places group my expenses by merchant');

-- Another user ------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select is((select count(*)::int from public.v_my_places), 0, 'Eve sees none of Alice''s places');
select throws_ok($$ select public.create_income((select account_id from public.accounts where name = 'Debit' limit 1), 5) $$,
  '22023', null, 'Eve cannot put income into an account she cannot see');

reset role;
set local role anon;
select throws_ok($$ select public.create_income(1, 5) $$, '42501', null, 'anon cannot log income');

reset role;
select * from finish();
rollback;
