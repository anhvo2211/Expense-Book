-- Receipt photos: an uploaded (unlinked) attachment is linked to the expense
-- create_expense saves, and nobody can link someone else's or a used photo.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 500);
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select public.create_wallet('Eve Cash', (select account_type_id from public.account_types where user_id is null and name = 'Cash'), 50);

set local role authenticated;
-- The app uploads the photo, then records it (as ScanStartScreen / ReceiptPhoto do).
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select lives_ok($$ insert into public.attachments (uploaded_by, storage_path, kind, ocr_status)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001/r1.jpg', 'receipt', 'pending') $$,
  'Alice records her uploaded receipt');
select set_config('test.att', (select attachment_id::text from public.attachments where storage_path like '%/r1.jpg'), true);

select set_config('test.txn', public.create_expense('2026-12-05', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit'), p_total => 12.00,
  p_attachment_id => current_setting('test.att')::bigint)::text, true);
set constraints all immediate;
set constraints all deferred;
select is((select transaction_id from public.attachments where attachment_id = current_setting('test.att')::bigint),
  current_setting('test.txn')::bigint, 'saving the expense links the photo to it');

select throws_ok(format($$ select public.create_expense('2026-12-06', 'aaaaaaaa-0000-0000-0000-000000000001',
  (select account_id from public.accounts where name = 'Debit'), p_total => 3.00, p_attachment_id => %s) $$, current_setting('test.att')),
  '22023', null, 'a photo already used by another expense cannot be linked again');
delete from public.attachments where attachment_id = current_setting('test.att')::bigint;
select is((select count(*)::int from public.attachments where attachment_id = current_setting('test.att')::bigint), 1,
  'a linked photo stays (the unlinked-only delete policy does not match it)');

-- Eve can neither see nor use Alice's photo
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select is((select count(*)::int from public.attachments), 0, 'Eve cannot see Alice''s receipt');
select throws_ok(format($$ select public.create_expense('2026-12-06', 'eeeeeeee-0000-0000-0000-000000000005',
  (select account_id from public.accounts where name = 'Eve Cash'), p_total => 3.00, p_attachment_id => %s) $$, current_setting('test.att')),
  '22023', null, 'Eve cannot link Alice''s photo to her expense');
select throws_ok($$ select public.create_expense('2026-12-06', 'eeeeeeee-0000-0000-0000-000000000005',
  (select account_id from public.accounts where name = 'Eve Cash'), p_total => 3.00, p_attachment_id => 999999) $$,
  '22023', null, 'an unknown photo is rejected');

reset role;
select * from finish();
rollback;
