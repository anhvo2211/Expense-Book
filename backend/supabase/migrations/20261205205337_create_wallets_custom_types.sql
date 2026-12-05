-- create_wallets: an account's category (account type) can now be a custom one
-- the user names while creating the account. Each element gives either
--   {"account_type_id": 3, ...}                          an existing category, or
--   {"type_name": "Venmo", "nature": "asset", ...}       a category by name.
-- A named category that the user (or the built-ins) already has is reused,
-- provided its nature matches; otherwise it is created in the same database
-- transaction as the accounts, so a failed call leaves no stray category.

create or replace function public.create_wallets(
  p_wallets     jsonb,                     -- [{"name", "account_type_id" | ("type_name", "nature"), "opening_balance", "credit_limit"}]
  p_occurred_on date default current_date  -- the caller's local date, for the opening entries
) returns bigint[]
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := private.require_uid();
  v_w         jsonb;
  v_ids       bigint[] := '{}'::bigint[];
  v_type_id   bigint;
  v_type_name text;
  v_nature    public.account_nature;
  v_existing  public.account_nature;
begin
  if p_wallets is null or jsonb_typeof(p_wallets) <> 'array' or jsonb_array_length(p_wallets) = 0 then
    raise exception 'add at least one account' using errcode = '22023';
  end if;
  if jsonb_array_length(p_wallets) > 20 then
    raise exception 'add at most 20 accounts at once' using errcode = '22023';
  end if;

  for v_w in select value from jsonb_array_elements(p_wallets) loop
    if jsonb_typeof(v_w) <> 'object'
       or jsonb_typeof(v_w -> 'name') is distinct from 'string'
       or (v_w ? 'opening_balance' and jsonb_typeof(v_w -> 'opening_balance') not in ('number', 'null'))
       or (v_w ? 'credit_limit'    and jsonb_typeof(v_w -> 'credit_limit')    not in ('number', 'null')) then
      raise exception 'each account needs a name and numeric amounts' using errcode = '22023';
    end if;

    if jsonb_typeof(v_w -> 'account_type_id') = 'number' then
      v_type_id := (v_w ->> 'account_type_id')::bigint;
    elsif jsonb_typeof(v_w -> 'type_name') = 'string' then
      v_type_name := btrim(v_w ->> 'type_name');
      if v_type_name = '' or length(v_type_name) > 40 then
        raise exception 'a category name must be 1 to 40 characters' using errcode = '22023';
      end if;
      if (v_w ->> 'nature') is null or (v_w ->> 'nature') not in ('asset', 'liability') then
        raise exception 'a new category must be an asset or a liability' using errcode = '22023';
      end if;
      v_nature := (v_w ->> 'nature')::public.account_nature;

      select account_type_id, nature into v_type_id, v_existing
      from public.account_types
      where (user_id is null or user_id = v_uid) and lower(name) = lower(v_type_name)
      order by user_id nulls first
      limit 1;
      if v_type_id is null then
        v_type_id := public.create_account_type(v_type_name, v_nature);
      elsif v_existing <> v_nature then
        raise exception 'the category "%" already exists with nature %', v_type_name, v_existing
          using errcode = '22023';
      end if;
    else
      raise exception 'each account needs an account_type_id, or a type_name and nature' using errcode = '22023';
    end if;

    -- create_wallet validates everything else (type ownership, amounts,
    -- unique name) and makes the first asset the default wallet.
    v_ids := v_ids || public.create_wallet(
      v_w ->> 'name',
      v_type_id,
      coalesce((v_w ->> 'opening_balance')::numeric, 0),
      (v_w ->> 'credit_limit')::numeric,
      null,
      coalesce(p_occurred_on, current_date));
  end loop;

  return v_ids;
end $$;

-- create or replace keeps the existing grants; restate them so this file is
-- correct on its own.
revoke execute on function public.create_wallets(jsonb, date) from public, anon;
grant execute on function public.create_wallets(jsonb, date) to authenticated;
