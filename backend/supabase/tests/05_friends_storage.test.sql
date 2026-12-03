-- Friends, guests, groups, and the receipts storage bucket.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'bob@test.dev'),
  ('cccccccc-0000-0000-0000-000000000003', 'carol@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');

set local role authenticated;

-- friend requests -------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select lives_ok($$ select public.send_friend_request('BOB@test.dev') $$, 'send a request by email (case-insensitive)');
select throws_ok($$ select public.send_friend_request('nobody@test.dev') $$, '22023', null, 'unknown email');
select throws_ok($$ select public.send_friend_request('alice@test.dev') $$, '22023', null, 'cannot add yourself');
select ok(not private.can_split_with('bbbbbbbb-0000-0000-0000-000000000002'), 'a pending friend cannot be split with yet');

select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-000000000002"}', true);
select is((select display_name from public.profiles where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'alice',
  'the requester''s name is visible to the recipient');
select lives_ok($$ select public.respond_friend_request('aaaaaaaa-0000-0000-0000-000000000001', true) $$, 'accept');
select throws_ok($$ select public.respond_friend_request('eeeeeeee-0000-0000-0000-000000000005', true) $$, '22023', null,
  'cannot accept a request that does not exist');

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select ok(private.can_split_with('bbbbbbbb-0000-0000-0000-000000000002'), 'an accepted friend can be split with');
select is((select count(*)::int from public.v_my_friends), 1, 'Alice lists Bob once');

-- guests -----------------------------------------------------------------------------
select lives_ok($$ select set_config('test.guest', public.add_guest('Carol')::text, true) $$, 'add a guest');
select throws_ok($$ select public.add_guest('carol') $$, '22023', null, 'guest names are unique per owner');

select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select is((select count(*)::int from public.profiles where user_id = current_setting('test.guest')::uuid), 0,
  'other users cannot see Alice''s guest');
select ok(not private.can_split_with(current_setting('test.guest')::uuid), 'nor split with her');

-- the guest signs up as carol@test.dev and becomes Alice's friend; Alice merges
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 100);
select public.create_expense(current_date, 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit'), null, null, null, 0, 0, 8.00, '[]',
  array['aaaaaaaa-0000-0000-0000-000000000001', current_setting('test.guest')]::uuid[], null);
select public.send_friend_request('carol@test.dev');
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-000000000003"}', true);
select public.respond_friend_request('aaaaaaaa-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select lives_ok($$ select public.merge_guest(current_setting('test.guest')::uuid, 'cccccccc-0000-0000-0000-000000000003') $$, 'merge guest into friend');
set constraints all immediate;
set constraints all deferred;
select is((select amount from public.v_my_balances where other_user = 'cccccccc-0000-0000-0000-000000000003'), 4.00::numeric,
  'the guest''s debt now belongs to the real Carol');

-- groups ----------------------------------------------------------------------------
select throws_ok($$ select public.create_group('Trip', array['eeeeeeee-0000-0000-0000-000000000005']::uuid[]) $$,
  '22023', null, 'groups only include friends');

-- storage -----------------------------------------------------------------------------
reset role;
select ok(not (select public from storage.buckets where id = 'receipts'), 'receipts bucket is private');
set local role authenticated;
select throws_ok($$ insert into storage.objects (bucket_id, name, owner)
                   values ('receipts', 'bbbbbbbb-0000-0000-0000-000000000002/x.jpg', 'aaaaaaaa-0000-0000-0000-000000000001') $$,
  '42501', null, 'cannot upload into another user''s folder');
select lives_ok($$ insert into storage.objects (bucket_id, name, owner)
                   values ('receipts', 'aaaaaaaa-0000-0000-0000-000000000001/x.jpg', 'aaaaaaaa-0000-0000-0000-000000000001') $$,
  'can upload into own folder');

reset role;
select * from finish();
rollback;
