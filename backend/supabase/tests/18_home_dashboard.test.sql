-- Home dashboard: category breakdown (top 5 + Other) and month statistics,
-- my share only, and nothing of anyone else's.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@test.dev'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@test.dev');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001"}', true);
select set_config('test.guest', public.add_guest('Bob')::text, true);
select public.create_wallet('Debit', (select account_type_id from public.account_types where user_id is null and name = 'Debit Card'), 1000);

create function pg_temp.spend(p_day date, p_total numeric, p_cat text, p_place text default null, p_shared boolean default false)
returns void language sql as $$
  select public.create_expense(p_day, 'aaaaaaaa-0000-0000-0000-000000000001',
    (select account_id from public.accounts where name = 'Debit' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), p_total => p_total,
    p_category_id => (select category_id from public.categories where name = p_cat and kind = 'expense' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    p_merchant => case when p_place is null then null else jsonb_build_object('name', p_place) end,
    p_split_with => case when p_shared then array['aaaaaaaa-0000-0000-0000-000000000001', current_setting('test.guest')]::uuid[] end);
$$;

-- November: 50 of food. December: 7 categories, one shared.
select pg_temp.spend('2026-11-10', 50, 'Food');
select pg_temp.spend('2026-12-01', 40, 'Food', 'Pho Hoa');
select pg_temp.spend('2026-12-02', 20, 'Food', 'Pho Hoa', true);      -- my share 10
select pg_temp.spend('2026-12-03', 30, 'Transport');
select pg_temp.spend('2026-12-04', 25, 'Shopping', 'Target');
select pg_temp.spend('2026-12-05', 15, 'Bills');
select pg_temp.spend('2026-12-06', 12, 'Health');
select pg_temp.spend('2026-12-07', 5, 'Travel');
select pg_temp.spend('2026-12-08', 3, 'Entertainment');
select public.create_income((select account_id from public.accounts where name = 'Debit' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 500, '2026-12-01');
set constraints all immediate;
set constraints all deferred;

set local role authenticated;
select results_eq($$ select name, amount, pct from public.get_category_breakdown('2026-12-15') $$,
  $$ values ('Food', 50.00::numeric, 35.7::numeric), ('Transport', 30.00, 21.4), ('Shopping', 25.00, 17.9),
            ('Bills', 15.00, 10.7), ('Health', 12.00, 8.6), ('Other', 8.00, 5.7) $$,
  'top 5 categories by my share, the rest folded into Other, largest first');
select is((select sum(amount) from public.get_category_breakdown('2026-12-15')), 140.00::numeric, 'the rows add up to my month spending');
select is((select category_id from public.get_category_breakdown('2026-12-15') where name = 'Other'), null::bigint, 'Other has no category id');

select results_eq($$ select spent, earned, net, last_month_spent, change_pct, expense_count from public.get_month_stats('2026-12-15', '2026-12-10') $$,
  $$ values (140.00::numeric, 500.00::numeric, 360.00::numeric, 50.00::numeric, 180.0::numeric, 8) $$,
  'spent, earned, net, change from last month, count');
select is((select avg_per_day from public.get_month_stats('2026-12-15', '2026-12-10')), 14.00::numeric,
  'daily average over the days so far (140 / 10)');
select is((select avg_per_day from public.get_month_stats('2026-11-15', '2026-12-10')), 1.67::numeric,
  'a past month averages over all of its days (50 / 30)');
select results_eq($$ select biggest_amount, biggest_place, top_place, top_place_amount from public.get_month_stats('2026-12-15', '2026-12-10') $$,
  $$ values (40.00::numeric, 'Pho Hoa'::text, 'Pho Hoa'::text, 50.00::numeric) $$, 'biggest expense and top place');

select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', true);
select is((select count(*)::int from public.get_category_breakdown('2026-12-15')), 0, 'another user sees no categories of mine');
select is((select spent from public.get_month_stats('2026-12-15', '2026-12-10')), 0.00::numeric, 'nor my spending');

reset role;
select * from finish();
rollback;
