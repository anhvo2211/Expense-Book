-- Home totals only add up accounts in the caller's home currency: there is
-- no FX conversion, so summing USD and EUR balances would be meaningless.
-- Accounts in other currencies still show individually on the Accounts screen.
create or replace function public.get_home_summary(p_today date)
returns table (
  total_assets      numeric,
  total_liabilities numeric,
  net_worth         numeric,
  owed_to_me        numeric,
  i_owe             numeric,
  month_spending    numeric
)
language sql stable security invoker set search_path = '' as $$
  with home as (
    select home_currency from public.profiles where user_id = (select auth.uid())
  ),
  balances as (
    select b.nature, b.balance
    from public.v_account_balances b
    where b.currency = (select home_currency from home)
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
      and t.currency = (select home_currency from home)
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
