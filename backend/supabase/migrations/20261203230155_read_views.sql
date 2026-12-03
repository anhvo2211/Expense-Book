-- Read-side views and helpers for the app (design.md section 8).
-- All are security invoker, so the RLS policies of the underlying tables apply.

-- One row per account of the caller. A liability's balance is <= 0; the app
-- shows display_amount (the amount owed, sign flipped) for liabilities.
create view public.v_account_balances with (security_invoker = true) as
select a.account_id,
       a.name,
       a.account_type_id,
       t.name       as type_name,
       t.nature,
       t.icon,
       t.sort_order,
       a.currency,
       a.credit_limit,
       a.is_default,
       a.is_archived,
       coalesce(sum(e.amount), 0)::numeric(12,2) as balance,
       (case when t.nature = 'liability' then -coalesce(sum(e.amount), 0)
             else coalesce(sum(e.amount), 0) end)::numeric(12,2) as display_amount,
       (a.credit_limit + coalesce(sum(e.amount), 0))::numeric(12,2) as available_credit
from public.accounts a
join public.account_types t on t.account_type_id = a.account_type_id
left join public.ledger_entries e on e.account_id = a.account_id
where a.user_id = (select auth.uid())
group by a.account_id, t.account_type_id;

-- Who owes whom, one row per pair. Positive a_owes_b: user_a owes user_b.
create view public.v_pairwise_balances with (security_invoker = true) as
with debts as (
  select s.user_id as debtor, t.paid_by as creditor, s.share_amount as amount
  from public.expense_splits s
  join public.transactions t on t.transaction_id = s.transaction_id
  where t.txn_type = 'expense' and s.user_id <> t.paid_by
  union all
  select st.to_user, st.from_user, st.amount        -- a repayment cancels debt
  from public.settlements st
)
select least(debtor, creditor)    as user_a,
       greatest(debtor, creditor) as user_b,
       sum(case when debtor < creditor then amount else -amount end)::numeric(12,2) as a_owes_b
from debts
group by 1, 2
having sum(case when debtor < creditor then amount else -amount end) <> 0;

-- The caller's side of v_pairwise_balances: positive amount = they owe me.
create view public.v_my_balances with (security_invoker = true) as
select p.user_id as other_user,
       p.display_name,
       p.is_guest,
       (case when b.user_a = (select auth.uid()) then -b.a_owes_b else b.a_owes_b end)::numeric(12,2) as amount
from public.v_pairwise_balances b
join public.profiles p
  on p.user_id = case when b.user_a = (select auth.uid()) then b.user_b else b.user_a end
where (select auth.uid()) in (b.user_a, b.user_b);

-- Expenses the caller is part of, with the caller's share. The calendar,
-- home and day views read this. my_share is 0 when the caller paid for others
-- but is not in the split.
create view public.v_my_expenses with (security_invoker = true) as
select t.transaction_id,
       t.occurred_on,
       t.description,
       m.name             as merchant_name,
       t.category_id,
       c.name             as category_name,
       pc.name            as parent_category_name,
       t.total_amount,
       t.currency,
       coalesce(s.share_amount, 0)::numeric(12,2) as my_share,
       t.paid_by,
       payer.display_name as paid_by_name,
       t.paid_by = (select auth.uid()) as i_paid,
       t.created_by,
       exists (select 1 from public.attachments a where a.transaction_id = t.transaction_id) as has_receipt,
       (select count(*) from public.expense_splits x where x.transaction_id = t.transaction_id)::int as people_count
from public.transactions t
left join public.expense_splits s
  on s.transaction_id = t.transaction_id and s.user_id = (select auth.uid())
left join public.merchants m   on m.merchant_id = t.merchant_id
left join public.categories c  on c.category_id = t.category_id
left join public.categories pc on pc.category_id = c.parent_id
join public.profiles payer     on payer.user_id = t.paid_by
where t.txn_type = 'expense'
  and (s.user_id is not null or t.paid_by = (select auth.uid()));

revoke all on public.v_account_balances, public.v_pairwise_balances,
  public.v_my_balances, public.v_my_expenses from anon;
grant select on public.v_account_balances, public.v_pairwise_balances,
  public.v_my_balances, public.v_my_expenses to authenticated;

-- My spending per day for one calendar month (always my share).
create function public.get_calendar_month(p_month date)
returns table (occurred_on date, my_spending numeric)
language sql stable security invoker set search_path = '' as $$
  select t.occurred_on, sum(s.share_amount)::numeric(12,2)
  from public.transactions t
  join public.expense_splits s on s.transaction_id = t.transaction_id
  where s.user_id = (select auth.uid())
    and t.txn_type = 'expense'
    and t.occurred_on >= date_trunc('month', p_month)::date
    and t.occurred_on <  (date_trunc('month', p_month) + interval '1 month')::date
  group by t.occurred_on
  order by t.occurred_on;
$$;

-- Everything the Home screen shows in one round trip. p_today is the
-- caller's local date (the database does not know their time zone).
create function public.get_home_summary(p_today date)
returns table (
  total_assets      numeric,
  total_liabilities numeric,
  net_worth         numeric,
  owed_to_me        numeric,
  i_owe             numeric,
  month_spending    numeric
)
language sql stable security invoker set search_path = '' as $$
  with balances as (
    select nature, balance from public.v_account_balances
  ),
  debts as (
    select coalesce(sum(amount) filter (where amount > 0), 0)  as owed_to_me,
           coalesce(-sum(amount) filter (where amount < 0), 0) as i_owe
    from public.v_my_balances
  ),
  spending as (
    select coalesce(sum(s.share_amount), 0) as month_spending
    from public.transactions t
    join public.expense_splits s on s.transaction_id = t.transaction_id
    where s.user_id = (select auth.uid())
      and t.txn_type = 'expense'
      and t.occurred_on >= date_trunc('month', p_today)::date
      and t.occurred_on <= p_today
  )
  select coalesce((select sum(balance) from balances where nature = 'asset'), 0)::numeric(12,2),
         coalesce((select -sum(balance) from balances where nature = 'liability'), 0)::numeric(12,2),
         (coalesce((select sum(balance) from balances), 0) + d.owed_to_me - d.i_owe)::numeric(12,2),
         d.owed_to_me::numeric(12,2),
         d.i_owe::numeric(12,2),
         sp.month_spending::numeric(12,2)
  from debts d cross join spending sp;
$$;

revoke execute on function public.get_calendar_month(date), public.get_home_summary(date) from public, anon;
grant execute on function public.get_calendar_month(date), public.get_home_summary(date) to authenticated;
