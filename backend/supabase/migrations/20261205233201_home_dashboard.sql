-- The Home dashboard: where my money went this month (by category) and a few
-- statistics. All amounts are my share, in my home currency (like
-- get_month_total), and all arithmetic happens here, not in the app.

-- ---------------------------------------------------------------------------
-- get_category_breakdown: my spending per expense category for one month,
-- largest first. The top 5 are listed; the rest (and uncategorized spending,
-- when it is not in the top 5) fold into one "Other" row (category_id NULL).
-- pct is each row's share of the month, rounded to 1 decimal.
-- ---------------------------------------------------------------------------
create function public.get_category_breakdown(p_month date)
returns table (category_id bigint, name text, amount numeric, pct numeric)
language sql stable security invoker set search_path = '' as $$
  with spent as (
    select e.category_id, coalesce(e.category_name, 'Uncategorized') as name, sum(e.my_share) as amount
    from public.v_my_expenses e
    where e.occurred_on >= date_trunc('month', p_month)::date
      and e.occurred_on <  (date_trunc('month', p_month) + interval '1 month')::date
      and e.currency = (select home_currency from public.profiles where user_id = (select auth.uid()))
      and e.my_share > 0
    group by e.category_id, coalesce(e.category_name, 'Uncategorized')
  ),
  ranked as (
    select s.*, row_number() over (order by s.amount desc, s.name) as rnk, sum(s.amount) over () as total
    from spent s
  ),
  folded as (
    select case when rnk <= 5 then r.category_id end as category_id,
           case when rnk <= 5 then r.name else 'Other' end as name,
           sum(r.amount) as amount,
           min(r.total) as total,
           min(rnk) as rnk
    from ranked r
    group by 1, 2, (rnk <= 5)
  )
  select f.category_id, f.name, f.amount::numeric(12,2), round(f.amount * 100 / f.total, 1)
  from folded f
  order by f.rnk > 5, f.amount desc, f.name;   -- "Other" last
$$;

-- ---------------------------------------------------------------------------
-- get_month_stats: one row of headline numbers for the month p_month is in.
-- p_today is the caller's local date: for the current month, the daily
-- average counts the days so far; for a past month, all of its days.
-- change_pct compares spending with the month before (NULL when that was 0).
-- ---------------------------------------------------------------------------
create function public.get_month_stats(p_month date, p_today date default current_date)
returns table (
  spent            numeric,
  earned           numeric,
  net              numeric,
  last_month_spent numeric,
  change_pct       numeric,
  expense_count    int,
  avg_per_day      numeric,
  biggest_amount   numeric,
  biggest_place    text,
  top_place        text,
  top_place_amount numeric
)
language sql stable security invoker set search_path = '' as $$
  with bounds as (
    select date_trunc('month', p_month)::date                        as first_day,
           (date_trunc('month', p_month) + interval '1 month')::date as next_month,
           (date_trunc('month', p_month) - interval '1 month')::date as prev_month,
           (select home_currency from public.profiles where user_id = (select auth.uid())) as home
  ),
  mine as (   -- my expenses this month and last month, home currency
    select e.*, e.occurred_on >= b.first_day as this_month
    from public.v_my_expenses e cross join bounds b
    where e.occurred_on >= b.prev_month and e.occurred_on < b.next_month
      and e.currency = b.home
  ),
  this_month as (
    select coalesce(sum(my_share), 0) as spent,
           count(*) filter (where my_share > 0)::int as expense_count
    from mine where this_month
  ),
  last_month as (
    select coalesce(sum(my_share), 0) as spent from mine where not this_month
  ),
  income as (
    select coalesce(sum(t.my_amount), 0) as earned
    from public.v_my_transactions t cross join bounds b
    where t.txn_type = 'income'
      and t.occurred_on >= b.first_day and t.occurred_on < b.next_month
      and t.currency = b.home
  ),
  biggest as (
    select my_share, coalesce(place_names, description, category_name, 'Expense') as place
    from mine where this_month and my_share > 0
    order by my_share desc, transaction_id
    limit 1
  ),
  places as (
    select m.name, sum(e.my_share) as amount
    from mine e
    join public.transaction_places tp on tp.transaction_id = e.transaction_id
    join public.merchants m on m.merchant_id = tp.merchant_id
    where e.this_month and e.my_share > 0
    group by m.name
    order by 2 desc, 1
    limit 1
  ),
  days as (   -- days of the month that have passed (all of them for a past month)
    select greatest(1, least(
             (b.next_month - b.first_day),
             (coalesce(p_today, current_date) - b.first_day + 1))) as n
    from bounds b
  )
  select tm.spent::numeric(12,2),
         i.earned::numeric(12,2),
         (i.earned - tm.spent)::numeric(12,2),
         lm.spent::numeric(12,2),
         case when lm.spent > 0 then round((tm.spent - lm.spent) * 100 / lm.spent, 1) end,
         tm.expense_count,
         round(tm.spent / d.n, 2),
         (select my_share from biggest)::numeric(12,2),
         (select place from biggest),
         (select name from places),
         (select amount from places)::numeric(12,2)
  from this_month tm cross join last_month lm cross join income i cross join days d;
$$;

revoke execute on function public.get_category_breakdown(date), public.get_month_stats(date, date) from public, anon;
grant execute on function public.get_category_breakdown(date), public.get_month_stats(date, date) to authenticated;
