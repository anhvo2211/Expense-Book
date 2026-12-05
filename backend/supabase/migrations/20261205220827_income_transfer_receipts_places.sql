-- Logging income, receipts on income and transfers, income on the calendar,
-- and the list of places the user has spent at.

-- ---------------------------------------------------------------------------
-- private.link_receipt: attach the caller's uploaded, still-unlinked receipt
-- photo to a transaction. Used inside the money-writing functions so the
-- photo is linked in the same database transaction as the money.
-- ---------------------------------------------------------------------------
create function private.link_receipt(p_attachment_id bigint, p_txn_id bigint, p_uid uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if p_attachment_id is null then
    return;
  end if;
  update public.attachments
  set transaction_id = p_txn_id
  where attachment_id = p_attachment_id and uploaded_by = p_uid and transaction_id is null;
  if not found then
    raise exception 'attachment % not found', p_attachment_id using errcode = '22023';
  end if;
end $$;
revoke execute on function private.link_receipt(bigint, bigint, uuid) from public;

-- ---------------------------------------------------------------------------
-- create_income: money coming in to one of the caller's accounts (pay,
-- a refund, a gift). The other side is the system External account, so the
-- ledger still sums to 0. Income is never spending and has no splits.
-- ---------------------------------------------------------------------------
create function public.create_income(
  p_account_id    bigint,
  p_amount        numeric,
  p_occurred_on   date   default current_date,
  p_description   text   default null,   -- where it came from: "Salary", "Refund from Target"
  p_attachment_id bigint default null    -- an uploaded receipt or pay slip photo
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_acc public.accounts;
  v_txn bigint;
begin
  perform private.assert_money(p_amount, 'amount');
  if p_account_id is null then
    raise exception 'choose the account the money went into' using errcode = '22023';
  end if;
  if length(btrim(p_description)) > 200 then
    raise exception 'the description is at most 200 characters' using errcode = '22023';
  end if;
  v_acc := private.own_active_account(p_account_id, v_uid);

  insert into public.transactions (txn_type, paid_by, created_by, occurred_on, description, total_amount, currency)
  values ('income', v_uid, v_uid, coalesce(p_occurred_on, current_date), nullif(btrim(p_description), ''), p_amount, v_acc.currency)
  returning transaction_id into v_txn;

  insert into public.ledger_entries (transaction_id, account_id, amount) values
    (v_txn, v_acc.account_id, p_amount),
    (v_txn, private.external_account_id(), -p_amount);

  perform private.link_receipt(p_attachment_id, v_txn, v_uid);
  return v_txn;
end $$;
revoke execute on function public.create_income(bigint, numeric, date, text, bigint) from public, anon;
grant execute on function public.create_income(bigint, numeric, date, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- create_transfer: same as before, plus an optional receipt photo. The old
-- 5-argument version is dropped so calls by name stay unambiguous.
-- ---------------------------------------------------------------------------
drop function public.create_transfer(bigint, bigint, numeric, date, text);

create function public.create_transfer(
  p_from_account  bigint,
  p_to_account    bigint,
  p_amount        numeric,
  p_occurred_on   date   default current_date,
  p_note          text   default null,
  p_attachment_id bigint default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_uid();
  v_from public.accounts;
  v_to   public.accounts;
  v_txn  bigint;
begin
  perform private.assert_money(p_amount, 'amount');
  if p_from_account is null or p_to_account is null or p_from_account = p_to_account then
    raise exception 'pick two different accounts' using errcode = '22023';
  end if;
  -- lock in id order so two concurrent transfers cannot deadlock
  if p_from_account < p_to_account then
    v_from := private.own_active_account(p_from_account, v_uid);
    v_to   := private.own_active_account(p_to_account, v_uid);
  else
    v_to   := private.own_active_account(p_to_account, v_uid);
    v_from := private.own_active_account(p_from_account, v_uid);
  end if;
  if v_from.currency <> v_to.currency then
    raise exception 'both accounts must use the same currency (% vs %)', v_from.currency, v_to.currency
      using errcode = '22023';
  end if;

  insert into public.transactions (txn_type, paid_by, created_by, occurred_on, description, total_amount, currency)
  values ('transfer', v_uid, v_uid, coalesce(p_occurred_on, current_date), nullif(btrim(p_note), ''), p_amount, v_from.currency)
  returning transaction_id into v_txn;

  insert into public.ledger_entries (transaction_id, account_id, amount) values
    (v_txn, v_from.account_id, -p_amount),
    (v_txn, v_to.account_id,    p_amount);

  perform private.link_receipt(p_attachment_id, v_txn, v_uid);
  return v_txn;
end $$;
revoke execute on function public.create_transfer(bigint, bigint, numeric, date, text, bigint) from public, anon;
grant execute on function public.create_transfer(bigint, bigint, numeric, date, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- get_calendar_month: per day, my spending (my share of expenses) and my
-- income (money in to my accounts). The return type changes, so drop first.
-- ---------------------------------------------------------------------------
drop function public.get_calendar_month(date);

create function public.get_calendar_month(p_month date)
returns table (occurred_on date, my_spending numeric, my_income numeric)
language sql stable security invoker set search_path = '' as $$
  with bounds as (
    select date_trunc('month', p_month)::date as first_day,
           (date_trunc('month', p_month) + interval '1 month')::date as next_month
  ),
  spending as (
    select t.occurred_on, sum(s.share_amount) as amount
    from public.transactions t
    join public.expense_splits s on s.transaction_id = t.transaction_id
    cross join bounds b
    where s.user_id = (select auth.uid())
      and t.txn_type = 'expense'
      and t.occurred_on >= b.first_day and t.occurred_on < b.next_month
    group by t.occurred_on
  ),
  income as (
    select t.occurred_on, sum(le.amount) as amount
    from public.transactions t
    join public.ledger_entries le on le.transaction_id = t.transaction_id
    join public.accounts a on a.account_id = le.account_id and a.user_id = (select auth.uid())
    cross join bounds b
    where t.txn_type = 'income'
      and t.occurred_on >= b.first_day and t.occurred_on < b.next_month
    group by t.occurred_on
  )
  select coalesce(sp.occurred_on, inc.occurred_on),
         coalesce(sp.amount, 0)::numeric(12,2),
         coalesce(inc.amount, 0)::numeric(12,2)
  from spending sp
  full join income inc on inc.occurred_on = sp.occurred_on
  order by 1;
$$;
revoke execute on function public.get_calendar_month(date) from public, anon;
grant execute on function public.get_calendar_month(date) to authenticated;

-- ---------------------------------------------------------------------------
-- v_my_places: every place where I had an expense (I paid it or share it),
-- with how many times, my total share there and the last visit.
-- ---------------------------------------------------------------------------
create view public.v_my_places with (security_invoker = true) as
select m.merchant_id,
       m.name,
       m.address,
       count(*)::int                       as visits,
       sum(e.my_share)::numeric(12,2)      as my_spent,
       max(e.occurred_on)                  as last_visit,
       min(e.currency)                     as currency
from public.v_my_expenses e
join public.transaction_places tp on tp.transaction_id = e.transaction_id
join public.merchants m           on m.merchant_id = tp.merchant_id
group by m.merchant_id, m.name, m.address;

revoke all on public.v_my_places from anon;
grant select on public.v_my_places to authenticated;
