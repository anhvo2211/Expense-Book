-- The set-based policies show exactly what the old per-row functions allowed:
-- for every seeded user, visible transactions = is_party, visible profiles =
-- is_connected, visible merchants = can_see_merchant.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users (id, email) values ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');

create function pg_temp.check_user(p_user uuid) returns setof text language plpgsql as $$
declare
  v_claims text := json_build_object('sub', p_user, 'role', 'authenticated')::text;
begin
  perform set_config('request.jwt.claims', v_claims, true);

  -- what the old functions allowed, computed as the owner (no RLS)
  create temp table if not exists want_txn (id bigint);
  create temp table if not exists want_prof (id uuid);
  create temp table if not exists want_merch (id bigint);
  truncate want_txn, want_prof, want_merch;
  insert into want_txn   select transaction_id from public.transactions where private.is_party(transaction_id);
  insert into want_prof  select user_id from public.profiles where private.is_connected(user_id);
  insert into want_merch select merchant_id from public.merchants where private.can_see_merchant(merchant_id);
  grant select on want_txn, want_prof, want_merch to authenticated;

  set local role authenticated;
  return next set_eq('select transaction_id from public.transactions', 'select id from want_txn',
                     format('transactions visible to %s match is_party', p_user));
  return next set_eq('select user_id from public.profiles', 'select id from want_prof',
                     format('profiles visible to %s match is_connected', p_user));
  return next set_eq('select merchant_id from public.merchants', 'select id from want_merch',
                     format('merchants visible to %s match can_see_merchant', p_user));
  reset role;
end $$;

select * from pg_temp.check_user('11111111-1111-1111-1111-111111111111');
select * from pg_temp.check_user('22222222-2222-2222-2222-222222222222');
select * from pg_temp.check_user('eeeeeeee-0000-0000-0000-000000000005');  -- a new user with nothing

select ok((select count(*) from public.transactions t
            where exists (select 1 from public.expense_splits s where s.transaction_id = t.transaction_id
                          and s.user_id = '11111111-1111-1111-1111-111111111111')) > 0,
          'the seed gives Alice transactions to compare (the checks are not empty)');

-- get_expenses_with returns the same rows the person screen used to build in three requests
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select set_eq(
  $$ select transaction_id from public.get_expenses_with('22222222-2222-2222-2222-222222222222') $$,
  $$ select e.transaction_id from public.v_my_expenses e
     where e.paid_by = '22222222-2222-2222-2222-222222222222'
        or e.transaction_id in (select transaction_id from public.expense_splits where user_id = '22222222-2222-2222-2222-222222222222') $$,
  'get_expenses_with = expenses the friend paid or shares');
select ok((select count(*) from public.get_expenses_with('22222222-2222-2222-2222-222222222222')) > 0, 'and there are some to compare');
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005","role":"authenticated"}', true);
select is((select count(*)::int from public.get_expenses_with('22222222-2222-2222-2222-222222222222')), 0,
  'another user sees none of them');
reset role;

select * from finish();
rollback;
