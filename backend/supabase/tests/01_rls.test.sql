-- RLS: every table has RLS, and one user cannot read another user's rows.
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

-- Setup (as postgres) --------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev', '{"display_name":"Alice"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'bob@test.dev',   '{"display_name":"Bob"}'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev',   '{"display_name":"Eve"}');

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select public.create_wallet('Alice Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 100);
select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Alice Debit'),
  '{"name":"Secret Shop"}', null, null, 0, 0, 12.00, '[]', null, null, 'private purchase');
insert into public.attachments (uploaded_by, storage_path)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001/one.jpg');
select public.add_guest('Carol');
select public.create_account_type('Alice Type', 'asset');
insert into public.categories (user_id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Alice Category');
set constraints all immediate;

-- 1. RLS is enabled on every public table --------------------------------------
select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0, 'every public table has RLS enabled');

-- 2. Alice sees her own rows ---------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select is((select count(*)::int from public.accounts), 1, 'Alice sees her account');
select is((select count(*)::int from public.ledger_entries), 2, 'Alice sees her own ledger entries, not External''s');
select is((select count(*)::int from public.transactions), 2, 'Alice sees her opening and expense');
select is((select count(*)::int from public.expense_splits), 1, 'Alice sees her split');
select is((select count(*)::int from public.attachments), 1, 'Alice sees her attachment');
select is((select count(*)::int from public.merchants), 1, 'Alice sees the merchant of her expense');
select is((select count(*)::int from public.transaction_places), 1, 'Alice sees the place of her expense');
select is((select count(*)::int from public.profiles where is_guest), 1, 'Alice sees her guest');

-- 3. Eve (a stranger) sees none of it -------------------------------------------
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select is((select count(*)::int from public.accounts), 0, 'Eve cannot read Alice''s accounts');
select is((select count(*)::int from public.ledger_entries), 0, 'Eve cannot read Alice''s ledger');
select is((select count(*)::int from public.transactions), 0, 'Eve cannot read Alice''s transactions');
select is((select count(*)::int from public.expense_splits), 0, 'Eve cannot read Alice''s splits');
select is((select count(*)::int from public.attachments), 0, 'Eve cannot read Alice''s attachments');
select is((select count(*)::int from public.merchants), 0, 'Eve cannot read merchants of others'' expenses');
select is((select count(*)::int from public.transaction_places), 0, 'Eve cannot read places of others'' expenses');
select is((select count(*)::int from public.profiles), 1, 'Eve sees only her own profile');
select is((select count(*)::int from public.account_types where user_id is not null), 0, 'Eve cannot read Alice''s custom types');
select is((select count(*)::int from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 0, 'Eve cannot read Alice''s categories');
select is((select count(*)::int from public.categories where kind = 'expense'), 8, 'Eve sees only her own default categories');
select is((select count(*)::int from public.v_my_expenses), 0, 'Eve''s expense view is empty');
select is((select count(*)::int from public.v_account_balances), 0, 'Eve''s balance view is empty');

-- 4. Clients cannot write money tables directly ---------------------------------
select throws_ok(
  $$ insert into public.transactions (txn_type, paid_by, created_by, occurred_on, total_amount)
     values ('expense', 'eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000005', current_date, 1) $$,
  '42501', null, 'authenticated cannot insert transactions directly');
select throws_ok(
  $$ update public.accounts set is_archived = true $$,
  '42501', null, 'authenticated cannot update accounts directly');
select throws_ok(
  $$ insert into public.attachments (uploaded_by, storage_path)
     values ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001/x.jpg') $$,
  '42501', null, 'Eve cannot add an attachment in Alice''s name');

-- 5. anon sees nothing and cannot call money RPCs --------------------------------
reset role;
set local role anon;
select throws_ok($$ select count(*) from public.accounts $$, '42501', null, 'anon has no access to tables');
select throws_ok(
  $$ select public.create_transfer(1, 2, 1) $$,
  '42501', null, 'anon cannot execute money RPCs');

reset role;
select * from finish();
rollback;
