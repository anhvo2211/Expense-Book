-- My spending (my share of expenses) for one calendar month, in my home
-- currency, for the Calendar header. Summed in SQL so the app never adds money.
create function public.get_month_total(p_month date)
returns numeric
language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(s.share_amount), 0)::numeric(12,2)
  from public.transactions t
  join public.expense_splits s on s.transaction_id = t.transaction_id
  where s.user_id = (select auth.uid())
    and t.txn_type = 'expense'
    and t.currency = (select home_currency from public.profiles where user_id = (select auth.uid()))
    and t.occurred_on >= date_trunc('month', p_month)::date
    and t.occurred_on <  (date_trunc('month', p_month) + interval '1 month')::date;
$$;

revoke execute on function public.get_month_total(date) from public, anon;
grant execute on function public.get_month_total(date) to authenticated;
