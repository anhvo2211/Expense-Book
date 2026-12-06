-- Remove account archiving.
--
-- Archiving hid an account with a zero balance. The feature is gone: every
-- account is always listed. Archived accounts (zero balance by rule) become
-- visible again, then the flag, its check, archive_account, and the places
-- that tested it are removed.

update public.accounts set is_archived = false where is_archived;

drop function public.archive_account(bigint);

-- Owned is enough now (there is no archived state to refuse).
create or replace function private.own_active_account(p_account bigint, p_uid uuid)
returns public.accounts
language plpgsql set search_path = '' as $$
declare
  v_acc public.accounts;
begin
  select * into v_acc from public.accounts
  where account_id = p_account and user_id = p_uid
  for update;
  if not found then
    raise exception 'account % not found', p_account using errcode = '42501';
  end if;
  return v_acc;
end $$;

-- settle_up: unchanged except that the friend's default wallet no longer
-- needs to be "not archived".
CREATE OR REPLACE FUNCTION public.settle_up(p_from_user uuid, p_to_user uuid, p_amount numeric, p_account_id bigint, p_occurred_on date DEFAULT CURRENT_DATE)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid       uuid := private.require_uid();
  v_other     uuid;
  v_other_p   public.profiles;
  v_mine      public.accounts;
  v_their_acc bigint;
  v_their_cur text;
  v_owed      numeric;
  v_txn       bigint;
begin
  perform private.assert_money(p_amount, 'amount');
  if p_from_user is null or p_to_user is null or p_from_user = p_to_user
     or v_uid not in (p_from_user, p_to_user) then
    raise exception 'a settlement is between you and one friend' using errcode = '22023';
  end if;
  v_other := case when v_uid = p_from_user then p_to_user else p_from_user end;
  if not private.can_split_with(v_other) then
    raise exception 'you can only settle up with your friends' using errcode = '22023';
  end if;

  v_mine := private.own_active_account(p_account_id, v_uid);

  -- what p_from_user owes p_to_user right now
  select coalesce(sum(case when b.user_a = p_from_user then b.a_owes_b else -b.a_owes_b end), 0)
    into v_owed
  from (
    select least(debtor, creditor) as user_a,
           sum(case when debtor < creditor then amount else -amount end) as a_owes_b
    from (
      select s.user_id as debtor, t.paid_by as creditor, s.share_amount as amount
      from public.expense_splits s
      join public.transactions t on t.transaction_id = s.transaction_id
      where t.txn_type = 'expense' and s.user_id <> t.paid_by
        and ((s.user_id = p_from_user and t.paid_by = p_to_user)
          or (s.user_id = p_to_user and t.paid_by = p_from_user))
      union all
      select st.to_user, st.from_user, st.amount
      from public.settlements st
      where (st.from_user = p_from_user and st.to_user = p_to_user)
         or (st.from_user = p_to_user and st.to_user = p_from_user)
    ) d
    group by 1
  ) b;
  if p_amount > v_owed then
    raise exception 'amount % is more than the % currently owed', p_amount, greatest(v_owed, 0)
      using errcode = '22023';
  end if;

  select * into v_other_p from public.profiles where user_id = v_other;
  if v_other_p.is_guest then
    v_their_acc := private.external_account_id();
  else
    select account_id, currency into v_their_acc, v_their_cur
    from public.accounts
    where user_id = v_other and is_default
    for update;
    if v_their_acc is null then
      raise exception '% has no default wallet yet', v_other_p.display_name using errcode = '22023';
    end if;
    if v_their_cur <> v_mine.currency then
      raise exception 'both wallets must use the same currency (% vs %)', v_mine.currency, v_their_cur
        using errcode = '22023';
    end if;
  end if;

  insert into public.transactions (txn_type, paid_by, created_by, occurred_on, description, total_amount, currency)
  values ('settlement', p_from_user, v_uid, coalesce(p_occurred_on, current_date), 'Settle up', p_amount, v_mine.currency)
  returning transaction_id into v_txn;

  insert into public.ledger_entries (transaction_id, account_id, amount) values
    (v_txn, case when v_uid = p_from_user then v_mine.account_id else v_their_acc end, -p_amount),
    (v_txn, case when v_uid = p_to_user   then v_mine.account_id else v_their_acc end,  p_amount);

  insert into public.settlements (from_user, to_user, amount, transaction_id)
  values (p_from_user, p_to_user, p_amount, v_txn);
  return v_txn;
end $function$;

-- v_account_balances without is_archived (same columns otherwise, same grants).
drop view public.v_account_balances;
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
       coalesce(sum(e.amount), 0)::numeric(12,2) as balance,
       (case when t.nature = 'liability' then -coalesce(sum(e.amount), 0)
             else coalesce(sum(e.amount), 0) end)::numeric(12,2) as display_amount,
       (a.credit_limit + coalesce(sum(e.amount), 0))::numeric(12,2) as available_credit
from public.accounts a
join public.account_types t on t.account_type_id = a.account_type_id
left join public.ledger_entries e on e.account_id = a.account_id
where a.user_id = (select auth.uid())
group by a.account_id, t.account_type_id;

revoke all on public.v_account_balances from anon;
grant select on public.v_account_balances to authenticated;

-- also drops the "not (is_default and is_archived)" check
alter table public.accounts drop column is_archived;
