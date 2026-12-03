-- Money invariants enforced by deferred constraint triggers (design.md 5.3).
-- They are deferred so they run at commit, after every row of a transaction
-- has been written. Tests force them with `set constraints all immediate`.
-- They are security definer so that RLS on the API roles (which hides, for
-- example, the External account's entries) never changes the sums they check.

-- 1. The ledger entries of one transaction sum to 0.
create function private.check_ledger_balanced() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_txn bigint := case when tg_op = 'DELETE' then old.transaction_id else new.transaction_id end;
  v_sum numeric;
begin
  select coalesce(sum(amount), 0) into v_sum
  from public.ledger_entries where transaction_id = v_txn;
  if v_sum <> 0 then
    raise exception 'ledger entries for transaction % sum to %, not 0', v_txn, v_sum
      using errcode = 'check_violation';
  end if;
  -- an UPDATE can move an entry to another transaction: check the old one too
  if tg_op = 'UPDATE' and old.transaction_id <> new.transaction_id then
    select coalesce(sum(amount), 0) into v_sum
    from public.ledger_entries where transaction_id = old.transaction_id;
    if v_sum <> 0 then
      raise exception 'ledger entries for transaction % sum to %, not 0', old.transaction_id, v_sum
        using errcode = 'check_violation';
    end if;
  end if;
  return null;
end $$;

create constraint trigger ledger_balanced
  after insert or update or delete on public.ledger_entries
  deferrable initially deferred
  for each row execute function private.check_ledger_balanced();

-- 2. Every expense has at least one split, and its splits sum to total_amount.
--    Non-expense transactions have no splits.
create function private.assert_splits_valid(p_txn bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_type  public.txn_type;
  v_total numeric;
  v_sum   numeric;
  v_count int;
begin
  select txn_type, total_amount into v_type, v_total
  from public.transactions where transaction_id = p_txn;
  if not found then
    return;  -- transaction deleted; its splits were deleted with it
  end if;

  select coalesce(sum(share_amount), 0), count(*) into v_sum, v_count
  from public.expense_splits where transaction_id = p_txn;

  if v_type = 'expense' then
    if v_count = 0 then
      raise exception 'expense % has no expense_splits rows', p_txn using errcode = 'check_violation';
    end if;
    if v_sum <> v_total then
      raise exception 'expense_splits of transaction % sum to %, total is %', p_txn, v_sum, v_total
        using errcode = 'check_violation';
    end if;
  elsif v_count > 0 then
    raise exception 'transaction % is a %, which cannot have expense_splits', p_txn, v_type
      using errcode = 'check_violation';
  end if;
end $$;

create function private.check_splits_from_splits() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('DELETE', 'UPDATE') then
    perform private.assert_splits_valid(old.transaction_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform private.assert_splits_valid(new.transaction_id);
  end if;
  return null;
end $$;

create function private.check_splits_from_transactions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_splits_valid(new.transaction_id);
  return null;
end $$;

create constraint trigger expense_splits_sum
  after insert or update or delete on public.expense_splits
  deferrable initially deferred
  for each row execute function private.check_splits_from_splits();

create constraint trigger transactions_splits_sum
  after insert or update of total_amount, txn_type on public.transactions
  deferrable initially deferred
  for each row execute function private.check_splits_from_transactions();

-- 3. Items of an itemized expense add up to its subtotal.
create function private.check_items_match_subtotal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_txn      bigint := case when tg_op = 'DELETE' then old.transaction_id else new.transaction_id end;
  v_subtotal numeric;
  v_items    numeric;
  v_count    int;
begin
  select subtotal into v_subtotal from public.transactions where transaction_id = v_txn;
  if not found then
    return null;
  end if;
  select coalesce(sum(line_total), 0), count(*) into v_items, v_count
  from public.transaction_items where transaction_id = v_txn;
  if v_count > 0 and v_items is distinct from v_subtotal then
    raise exception 'items of transaction % sum to %, subtotal is %', v_txn, v_items, v_subtotal
      using errcode = 'check_violation';
  end if;
  return null;
end $$;

create constraint trigger transaction_items_sum
  after insert or update or delete on public.transaction_items
  deferrable initially deferred
  for each row execute function private.check_items_match_subtotal();

-- 4. A settlement row always belongs to a settlement transaction for the same amount.
create function private.check_settlement_transaction() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.transactions t
    where t.transaction_id = new.transaction_id
      and t.txn_type = 'settlement'
      and t.total_amount = new.amount
  ) then
    raise exception 'settlement % must point to a settlement transaction of %', new.settlement_id, new.amount
      using errcode = 'check_violation';
  end if;
  return null;
end $$;

create constraint trigger settlements_match_transaction
  after insert or update on public.settlements
  deferrable initially deferred
  for each row execute function private.check_settlement_transaction();

revoke execute on function private.check_ledger_balanced(), private.assert_splits_valid(bigint),
  private.check_splits_from_splits(), private.check_splits_from_transactions(),
  private.check_items_match_subtotal(), private.check_settlement_transaction() from public;
