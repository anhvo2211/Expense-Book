-- create_wallets with custom categories: created in the same transaction,
-- reused when the name already exists, and private to their owner.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'bob@test.dev');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);

select lives_ok($$
  select public.create_wallets(jsonb_build_array(
    jsonb_build_object('name', 'My Venmo',  'type_name', ' Venmo ', 'nature', 'asset', 'opening_balance', 25),
    jsonb_build_object('name', 'Work Venmo','type_name', 'venmo',   'nature', 'asset'),
    jsonb_build_object('name', 'Pocket',    'type_name', 'Cash',    'nature', 'asset', 'opening_balance', 5),
    jsonb_build_object('name', 'Dad',       'type_name', 'Family loan', 'nature', 'liability', 'opening_balance', 200)), '2026-12-01') $$,
  'accounts can name a new or existing category');
set constraints all immediate;
set constraints all deferred;

select is((select count(*)::int from public.account_types where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 2,
  'one custom category per new name (Venmo, Family loan), matched case-insensitively');
select is((select t.user_id from public.accounts a join public.account_types t using (account_type_id) where a.name = 'Pocket'), null,
  'a name that matches a built-in reuses the built-in');
select results_eq(
  $$ select name, type_name, nature::text, balance from public.v_account_balances order by name $$,
  $$ values ('Dad', 'Family loan', 'liability', -200.00::numeric), ('My Venmo', 'Venmo', 'asset', 25.00),
            ('Pocket', 'Cash', 'asset', 5.00), ('Work Venmo', 'Venmo', 'asset', 0.00) $$,
  'balances are signed by the custom category''s nature');

-- Bad input, and all or nothing ------------------------------------------------------------
select throws_ok($$ select public.create_wallets('[{"name": "X", "type_name": "Cash", "nature": "liability"}]') $$,
  '22023', null, 'an existing category with another nature is rejected');
select throws_ok($$ select public.create_wallets('[{"name": "X", "type_name": "Zelle"}]') $$,
  '22023', null, 'a new category needs a nature');
select throws_ok($$ select public.create_wallets('[{"name": "X", "type_name": "  ", "nature": "asset"}]') $$,
  '22023', null, 'a category name cannot be blank');
select throws_ok($$ select public.create_wallets(jsonb_build_array(
    jsonb_build_object('name', 'Z1', 'type_name', 'Zelle', 'nature', 'asset'),
    jsonb_build_object('name', 'Z2', 'type_name', 'Zelle', 'nature', 'asset', 'opening_balance', -1))) $$,
  '22023', null, 'a bad account fails the whole call');
select is((select count(*)::int from public.account_types where name = 'Zelle'), 0,
  'and the category it would have created is not kept');

-- Another user cannot see or reuse Alice's custom category ------------------------------------
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-000000000002"}', true);
select is((select count(*)::int from public.account_types where name = 'Venmo'), 0, 'Bob cannot see Alice''s category');
select lives_ok($$ select public.create_wallets('[{"name": "Bob Venmo", "type_name": "Venmo", "nature": "asset"}]') $$,
  'Bob gets his own Venmo category');

reset role;
select * from finish();
rollback;
