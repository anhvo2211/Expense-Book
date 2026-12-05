-- Small, readable demo data (runs after migrations on `supabase db reset`).
-- Log in as alice@example.com or bob@example.com, password: password123
--
-- Alice: Everyday Debit, a Visa credit card and an Owe account for Mom.
-- Bob:   a registered friend of Alice.
-- Carol: a guest Alice created (she has not signed up).
-- Every money row is written through the same RPC functions the app uses.

-- ---------------------------------------------------------------------------
-- Users (the auth trigger creates their profiles)
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
) values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'authenticated', 'authenticated',
   'alice@example.com', extensions.crypt('password123', extensions.gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{"display_name":"Alice"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'authenticated', 'authenticated',
   'bob@example.com', extensions.crypt('password123', extensions.gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{"display_name":"Bob"}', now(), now(), '', '', '', '');

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text,
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', now(), now(), now()
from auth.users u
where u.id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');

-- ---------------------------------------------------------------------------
-- Act as Bob: a wallet, then a friend request to Alice
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', false);

select public.create_wallet('Bob Checking',
  (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'),
  500, null, null, current_date - 30);

select public.send_friend_request('alice@example.com');

-- ---------------------------------------------------------------------------
-- Act as Alice
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);

select public.respond_friend_request('22222222-2222-2222-2222-222222222222', true);
select public.add_guest('Carol');

-- Wallets: opening balances (design.md 5.5)
select public.create_wallet('Everyday Debit',
  (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'),
  1000, null, null, current_date - 30);
select public.create_wallet('Visa',
  (select account_type_id from public.account_types where user_id is null and name = 'Credit Card'),
  300, 1500, null, current_date - 30);
select public.create_wallet('Mom',
  (select account_type_id from public.account_types where user_id is null and name = 'Owe'),
  0, null, null, current_date - 30);
select public.create_account_type('Gift Card', 'asset', 'gift');

-- $50 dinner on the credit card (a personal expense: one split row for Alice)
select public.create_expense(
  current_date - 2,
  '11111111-1111-1111-1111-111111111111',
  (select account_id from public.accounts where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Visa'),
  '{"name": "Nonna''s Trattoria"}',
  (select category_id from public.categories where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Food'),
  null, 0, 0, 50.00,
  '[]', null, null, 'Dinner');

-- Pay the $350 card bill: a transfer, not spending
select public.create_transfer(
  (select account_id from public.accounts where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Everyday Debit'),
  (select account_id from public.accounts where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Visa'),
  350.00, current_date - 1, 'Card bill');

-- Borrow $200 from Mom: the Owe account goes to -200, the debit card up by 200
select public.create_transfer(
  (select account_id from public.accounts where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Mom'),
  (select account_id from public.accounts where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Everyday Debit'),
  200.00, current_date - 1, 'Borrowed from Mom');

-- One errand, two places: a $30 Shopping expense at a pharmacy and a bookstore
select public.create_expense(
  current_date - 3,
  '11111111-1111-1111-1111-111111111111',
  (select account_id from public.accounts where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Everyday Debit'),
  '[{"name": "Walgreens"}, {"name": "Green Apple Books", "address": "506 Clement St"}]',
  (select category_id from public.categories where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Shopping'),
  null, 0, 0, 30.00,
  '[]', null, null, 'Errands');

-- The Trader Joe's receipt from design.md section 4, shared with Bob and Carol.
-- The chips had a $1.00 instant saving, folded into the item as a discount.
select public.create_expense(
  current_date,
  '11111111-1111-1111-1111-111111111111',
  (select account_id from public.accounts where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Everyday Debit'),
  '{"name": "TRADER JOE''S #552", "address": "1 Market St"}',
  (select category_id from public.categories where user_id = '11111111-1111-1111-1111-111111111111' and name = 'Food'),
  19.00, 1.60, 0, 20.60,
  jsonb_build_array(
    jsonb_build_object('name', 'Milk',        'quantity', 1, 'unit_price', 4.00, 'ocr_confidence', 98,
      'shared_with', jsonb_build_array('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
                                       (select user_id from public.profiles where display_name = 'Carol' and is_guest))),
    jsonb_build_object('name', 'Bananas',     'quantity', 5, 'unit_price', 0.40, 'ocr_confidence', 84,
      'shared_with', jsonb_build_array('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
                                       (select user_id from public.profiles where display_name = 'Carol' and is_guest))),
    jsonb_build_object('name', 'Shampoo',     'quantity', 1, 'unit_price', 9.00, 'ocr_confidence', 95,
      'shared_with', jsonb_build_array('11111111-1111-1111-1111-111111111111')),
    jsonb_build_object('name', 'Chips',       'quantity', 1, 'unit_price', 5.00, 'discount', 1.00, 'ocr_confidence', 97,
      'shared_with', jsonb_build_array('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'))
  ),
  null, null, null);

select set_config('request.jwt.claims', '', false);
