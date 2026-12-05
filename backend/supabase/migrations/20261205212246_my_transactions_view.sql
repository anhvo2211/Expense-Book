-- v_my_transactions: every transaction the caller is part of, of any type,
-- for the calendar's day sheet and its searchable month list.
--   expense     the caller shares it or paid it; my_amount is the caller's share
--   transfer    between the caller's accounts; my_amount is the amount moved
--   settlement, opening, income
--               touches one of the caller's accounts; my_amount is the net
--               change to the caller's accounts (negative = money out)
-- account_names lists the caller's accounts the transaction touched (for a
-- transfer, "From → To"), so the app can search by account. Other users'
-- accounts never appear: the view is security_invoker, so accounts and
-- ledger_entries RLS (owners only) still apply.

create view public.v_my_transactions with (security_invoker = true) as
select t.transaction_id,
       t.occurred_on,
       t.txn_type,
       t.description,
       (select string_agg(m.name, ', ' order by tp.position, m.name)
        from public.transaction_places tp
        join public.merchants m on m.merchant_id = tp.merchant_id
        where tp.transaction_id = t.transaction_id) as place_names,
       c.name             as category_name,
       t.total_amount,
       t.currency,
       (case t.txn_type
          when 'expense'  then coalesce(s.share_amount, 0)
          when 'transfer' then t.total_amount
          else mine.net
        end)::numeric(12,2) as my_amount,
       mine.account_names,
       t.paid_by,
       payer.display_name as paid_by_name,
       t.paid_by = (select auth.uid()) as i_paid,
       (select count(*) from public.expense_splits x where x.transaction_id = t.transaction_id)::int as people_count
from public.transactions t
left join public.expense_splits s
  on s.transaction_id = t.transaction_id and s.user_id = (select auth.uid())
left join lateral (
  select sum(le.amount) as net,
         string_agg(a.name, case when t.txn_type = 'transfer' then ' → ' else ', ' end
                    order by le.amount, a.name) as account_names   -- money out first
  from public.ledger_entries le
  join public.accounts a on a.account_id = le.account_id
  where le.transaction_id = t.transaction_id
    and a.user_id = (select auth.uid())
) mine on true
left join public.categories c on c.category_id = t.category_id
join public.profiles payer    on payer.user_id = t.paid_by
where (t.txn_type = 'expense' and (s.user_id is not null or t.paid_by = (select auth.uid())))
   or (t.txn_type <> 'expense' and mine.account_names is not null);

revoke all on public.v_my_transactions from anon;
grant select on public.v_my_transactions to authenticated;
