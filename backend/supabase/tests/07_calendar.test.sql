-- Calendar helpers: per-day and per-month spending are the caller's share only.
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select set_config('test.guest', public.add_guest('Carol')::text, true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 500);
select public.create_wallet('Visa', (select account_type_id from public.account_types where user_id is null and name = 'Credit Card'), 100);
select public.create_expense('2026-12-03', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), p_total => 10.00,
  p_split_with => array['aaaaaaaa-0000-0000-0000-000000000001', current_setting('test.guest')]::uuid[]);
select public.create_expense('2026-12-20', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), p_total => 7.25);
select public.create_expense('2026-11-30', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), p_total => 99.00);
select public.create_transfer((select account_id from public.accounts where name = 'Debit' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  (select account_id from public.accounts where name = 'Visa' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 100, '2026-12-05');
set constraints all immediate;

set local role authenticated;
select results_eq($$ select occurred_on::text, my_spending from public.get_calendar_month('2026-12-15') $$,
  $$ values ('2026-12-03', 5.00::numeric), ('2026-12-20', 7.25) $$, 'per-day totals are my share; transfers are not spending');
select is(public.get_month_total('2026-12-01'), 12.25::numeric, 'month total is my share for that month only');

select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select is(public.get_month_total('2026-12-01'), 0.00::numeric, 'another user sees none of it');
select is((select count(*)::int from public.get_calendar_month('2026-12-01')), 0, 'nor any calendar days');

reset role;
select * from finish();
rollback;
