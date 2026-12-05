-- First-run setup: create several wallets, each with its current balance, in
-- one database transaction. If any one is invalid, none is created.
--
-- Whether a user still needs setup is derived (they own no accounts at all),
-- not stored, so there is no onboarding flag to keep in step.

create function public.create_wallets(
  p_wallets     jsonb,                     -- [{"name", "account_type_id", "opening_balance", "credit_limit"}]
  p_occurred_on date default current_date  -- the caller's local date, for the opening entries
) returns bigint[]
language plpgsql security definer set search_path = '' as $$
declare
  v_w   jsonb;
  v_ids bigint[] := '{}'::bigint[];
begin
  perform private.require_uid();
  if p_wallets is null or jsonb_typeof(p_wallets) <> 'array' or jsonb_array_length(p_wallets) = 0 then
    raise exception 'add at least one account' using errcode = '22023';
  end if;
  if jsonb_array_length(p_wallets) > 20 then
    raise exception 'add at most 20 accounts at once' using errcode = '22023';
  end if;

  for v_w in select value from jsonb_array_elements(p_wallets) loop
    if jsonb_typeof(v_w) <> 'object'
       or jsonb_typeof(v_w -> 'name') is distinct from 'string'
       or jsonb_typeof(v_w -> 'account_type_id') is distinct from 'number'
       or (v_w ? 'opening_balance' and jsonb_typeof(v_w -> 'opening_balance') not in ('number', 'null'))
       or (v_w ? 'credit_limit'    and jsonb_typeof(v_w -> 'credit_limit')    not in ('number', 'null')) then
      raise exception 'each account needs a name, an account_type_id and numeric amounts' using errcode = '22023';
    end if;
    -- create_wallet validates everything else (type, amounts, unique name)
    -- and makes the first asset the default wallet.
    v_ids := v_ids || public.create_wallet(
      v_w ->> 'name',
      (v_w ->> 'account_type_id')::bigint,
      coalesce((v_w ->> 'opening_balance')::numeric, 0),
      (v_w ->> 'credit_limit')::numeric,
      null,
      coalesce(p_occurred_on, current_date));
  end loop;

  return v_ids;
end $$;

revoke execute on function public.create_wallets(jsonb, date) from public, anon;
grant execute on function public.create_wallets(jsonb, date) to authenticated;
