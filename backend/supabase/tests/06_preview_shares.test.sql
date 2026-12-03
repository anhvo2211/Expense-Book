-- preview_expense_shares: same rounding as create_expense, no writes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into auth.users (id, email) values ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);

select results_eq(
  $$ select share from public.preview_expense_shares(21.60, '[
       {"name":"Milk","unit_price":4.00,"shared_with":["00000000-0000-0000-0000-00000000000a","00000000-0000-0000-0000-00000000000b","00000000-0000-0000-0000-00000000000c"]},
       {"name":"Bananas","quantity":5,"unit_price":0.40,"shared_with":["00000000-0000-0000-0000-00000000000a","00000000-0000-0000-0000-00000000000b","00000000-0000-0000-0000-00000000000c"]},
       {"name":"Shampoo","unit_price":9.00,"shared_with":["00000000-0000-0000-0000-00000000000a"]},
       {"name":"Chips","unit_price":5.00,"shared_with":["00000000-0000-0000-0000-00000000000a","00000000-0000-0000-0000-00000000000b"]}]')
     order by user_id $$,
  $$ values (14.58::numeric), (4.86), (2.16) $$,
  'preview matches the design.md worked example');

select results_eq(
  $$ select share from public.preview_expense_shares(10.00, '[]',
       array['00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c']::uuid[])
     order by user_id $$,
  $$ values (3.34::numeric), (3.33), (3.33) $$,
  'equal split preview');

select results_eq(
  $$ select user_id::text, share from public.preview_expense_shares(5.00) $$,
  $$ values ('aaaaaaaa-0000-0000-0000-000000000001', 5.00::numeric) $$,
  'no items and no people: the caller pays it all');

select throws_ok($$ select * from public.preview_expense_shares(0) $$, '22023', null, 'total must be positive');
select throws_ok($$ select * from public.preview_expense_shares(5, '[{"name":"A","unit_price":5,"shared_with":[]}]') $$,
  '22023', null, 'items need people');

reset role;
select * from finish();
rollback;
