-- Money-writing RPC functions (design.md section 7).
-- Each one runs in a single database transaction. They are security definer
-- because clients have no write privileges on money tables, so every one:
--   * sets search_path = '' and schema-qualifies every name
--   * checks (select auth.uid()) and validates all of its inputs
--   * is revoked from public/anon and granted to authenticated only
-- Bad input raises SQLSTATE 22023 (invalid_parameter_value); acting on
-- something the caller does not own raises 42501 (insufficient_privilege).

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------
create function private.require_uid() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if exists (select 1 from public.profiles where user_id = v_uid and is_guest) then
    raise exception 'guest profiles cannot act' using errcode = '42501';
  end if;
  return v_uid;
end $$;

-- A money amount: not null, at most 2 decimals, within numeric(12,2), and
-- positive (or non-negative when p_allow_zero).
create function private.assert_money(p_value numeric, p_label text, p_allow_zero boolean default false)
returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_value is null then
    raise exception '% is required', p_label using errcode = '22023';
  end if;
  if p_value <> round(p_value, 2) then
    raise exception '% must have at most 2 decimals', p_label using errcode = '22023';
  end if;
  if p_value >= 10000000000 then
    raise exception '% is too large', p_label using errcode = '22023';
  end if;
  if p_allow_zero and p_value < 0 then
    raise exception '% cannot be negative', p_label using errcode = '22023';
  elsif not p_allow_zero and p_value <= 0 then
    raise exception '% must be greater than 0', p_label using errcode = '22023';
  end if;
end $$;

create function private.external_account_id() returns bigint
language sql stable set search_path = '' as $$
  select account_id from public.accounts where user_id is null and name = 'External';
$$;

create function private.account_balance(p_account bigint) returns numeric
language sql stable set search_path = '' as $$
  select coalesce(sum(amount), 0) from public.ledger_entries where account_id = p_account;
$$;

-- Lock and return one of the caller's own, active accounts.
create function private.own_active_account(p_account bigint, p_uid uuid)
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
  if v_acc.is_archived then
    raise exception 'account % is archived', p_account using errcode = '22023';
  end if;
  return v_acc;
end $$;

create function private.normalize_merchant(p_name text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(
           regexp_replace(lower(p_name), '\s*(#|no\.?|store)\s*\d+\s*$', ''),  -- store numbers
           '\s+', ' ', 'g'));
$$;

-- Split p_total among p_users in proportion to p_weights, rounded to the cent
-- by largest remainder so the shares sum exactly to p_total. Ties go to the
-- smaller user_id, so the result is deterministic.
create function private.largest_remainder(p_total numeric, p_users uuid[], p_weights numeric[])
returns table (user_id uuid, share numeric)
language plpgsql immutable set search_path = '' as $$
declare
  v_weight_sum numeric;
begin
  if cardinality(p_users) is distinct from cardinality(p_weights) or cardinality(p_users) = 0 then
    raise exception 'users and weights must be non-empty arrays of equal length' using errcode = '22023';
  end if;
  select sum(w) into v_weight_sum from unnest(p_weights) as w;
  if v_weight_sum is null or v_weight_sum <= 0 then
    raise exception 'weights must sum to more than 0' using errcode = '22023';
  end if;

  return query
  with exact as (
    select u.uid, p_total * u.w / v_weight_sum as exact_share
    from unnest(p_users, p_weights) as u(uid, w)
  ),
  floored as (
    select e.uid,
           floor(e.exact_share * 100) / 100               as base_share,
           e.exact_share * 100 - floor(e.exact_share * 100) as remainder
    from exact e
  ),
  ranked as (
    select f.uid, f.base_share,
           row_number() over (order by f.remainder desc, f.uid)    as rnk,
           round((p_total - sum(f.base_share) over ()) * 100)::int as cents_left
    from floored f
  )
  select r.uid,
         (r.base_share + case when r.rnk <= r.cents_left then 0.01 else 0 end)::numeric(12,2)
  from ranked r;
end $$;

revoke execute on function private.require_uid(), private.assert_money(numeric, text, boolean),
  private.external_account_id(), private.account_balance(bigint),
  private.own_active_account(bigint, uuid), private.normalize_merchant(text),
  private.largest_remainder(numeric, uuid[], numeric[]) from public;

-- ---------------------------------------------------------------------------
-- Account types and wallets
-- ---------------------------------------------------------------------------
create function public.create_account_type(
  p_name   text,
  p_nature public.account_nature,
  p_icon   text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_uid();
  v_name text := btrim(p_name);
  v_id   bigint;
begin
  if v_name is null or v_name = '' then
    raise exception 'name is required' using errcode = '22023';
  end if;
  if p_nature is null then
    raise exception 'nature must be asset or liability' using errcode = '22023';
  end if;
  if exists (select 1 from public.account_types
             where (user_id is null or user_id = v_uid) and lower(name) = lower(v_name)) then
    raise exception 'an account type named "%" already exists', v_name using errcode = '22023';
  end if;

  insert into public.account_types (user_id, name, nature, icon)
  values (v_uid, v_name, p_nature, p_icon)
  returning account_type_id into v_id;
  return v_id;
end $$;

create function public.create_wallet(
  p_name            text,
  p_account_type_id bigint,
  p_opening_balance numeric default 0,   -- for a liability: the amount owed, as a positive number
  p_credit_limit    numeric default null,
  p_currency        text    default null,
  p_occurred_on     date    default current_date
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := private.require_uid();
  v_name     text := btrim(p_name);
  v_nature   public.account_nature;
  v_currency text;
  v_opening  numeric := coalesce(p_opening_balance, 0);
  v_signed   numeric;
  v_is_first_asset boolean;
  v_acc_id   bigint;
  v_txn_id   bigint;
begin
  if v_name is null or v_name = '' then
    raise exception 'name is required' using errcode = '22023';
  end if;

  select nature into v_nature from public.account_types
  where account_type_id = p_account_type_id and (user_id is null or user_id = v_uid);
  if not found then
    raise exception 'account type % not found', p_account_type_id using errcode = '22023';
  end if;

  perform private.assert_money(v_opening, 'opening balance', true);
  if p_credit_limit is not null then
    if v_nature <> 'liability' then
      raise exception 'only liability accounts can have a credit limit' using errcode = '22023';
    end if;
    perform private.assert_money(p_credit_limit, 'credit limit');
  end if;

  select coalesce(upper(p_currency), home_currency) into v_currency
  from public.profiles where user_id = v_uid;
  if v_currency !~ '^[A-Z]{3}$' then
    raise exception 'currency must be a 3-letter code' using errcode = '22023';
  end if;

  if exists (select 1 from public.accounts where user_id = v_uid and lower(name) = lower(v_name)) then
    raise exception 'you already have an account named "%"', v_name using errcode = '22023';
  end if;

  v_is_first_asset := v_nature = 'asset'
    and not exists (select 1 from public.accounts where user_id = v_uid and is_default);

  insert into public.accounts (user_id, account_type_id, name, currency, credit_limit, is_default)
  values (v_uid, p_account_type_id, v_name, v_currency, p_credit_limit, v_is_first_asset)
  returning account_id into v_acc_id;

  if v_opening > 0 then
    v_signed := case when v_nature = 'liability' then -v_opening else v_opening end;
    insert into public.transactions (txn_type, paid_by, created_by, occurred_on, description, total_amount, currency)
    values ('opening', v_uid, v_uid, coalesce(p_occurred_on, current_date), 'Opening balance', v_opening, v_currency)
    returning transaction_id into v_txn_id;

    insert into public.ledger_entries (transaction_id, account_id, amount) values
      (v_txn_id, v_acc_id, v_signed),
      (v_txn_id, private.external_account_id(), -v_signed);
  end if;

  return v_acc_id;
end $$;

create function public.rename_account(p_account_id bigint, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_uid();
  v_name text := btrim(p_name);
begin
  if v_name is null or v_name = '' then
    raise exception 'name is required' using errcode = '22023';
  end if;
  perform private.own_active_account(p_account_id, v_uid);
  if exists (select 1 from public.accounts
             where user_id = v_uid and lower(name) = lower(v_name) and account_id <> p_account_id) then
    raise exception 'you already have an account named "%"', v_name using errcode = '22023';
  end if;
  update public.accounts set name = v_name where account_id = p_account_id;
end $$;

create function public.set_default_account(p_account_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_acc public.accounts := private.own_active_account(p_account_id, v_uid);
begin
  if (select nature from public.account_types where account_type_id = v_acc.account_type_id) <> 'asset' then
    raise exception 'the default wallet must be an asset account' using errcode = '22023';
  end if;
  update public.accounts set is_default = false where user_id = v_uid and is_default and account_id <> p_account_id;
  update public.accounts set is_default = true where account_id = p_account_id;
end $$;

create function public.archive_account(p_account_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := private.require_uid();
  v_balance numeric;
begin
  perform private.own_active_account(p_account_id, v_uid);
  v_balance := private.account_balance(p_account_id);
  if v_balance <> 0 then
    raise exception 'account balance is %, it must be 0 to archive', v_balance using errcode = '22023';
  end if;
  update public.accounts set is_archived = true, is_default = false where account_id = p_account_id;
end $$;

-- ---------------------------------------------------------------------------
-- Expenses
-- ---------------------------------------------------------------------------
-- Shared body of create_expense and update_expense. p_txn_id is NULL to
-- create, or an existing expense of the caller to rewrite.
create function private.save_expense(
  p_txn_id        bigint,
  p_occurred_on   date,
  p_paid_by       uuid,
  p_account_id    bigint,
  p_merchant      jsonb,
  p_category_id   bigint,
  p_subtotal      numeric,
  p_tax           numeric,
  p_tip           numeric,
  p_total         numeric,
  p_items         jsonb,
  p_split_with    uuid[],
  p_attachment_id bigint,
  p_description   text
) returns bigint
language plpgsql set search_path = '' as $$
declare
  v_uid          uuid := private.require_uid();
  v_tax          numeric := coalesce(p_tax, 0);
  v_tip          numeric := coalesce(p_tip, 0);
  v_items        jsonb := coalesce(p_items, '[]'::jsonb);
  v_subtotal     numeric := p_subtotal;
  v_items_sum    numeric;
  v_currency     text;
  v_acc          public.accounts;
  v_people       uuid[];
  v_weights      numeric[];
  v_person       uuid;
  v_item         jsonb;
  v_merchant_id  bigint;
  v_merchant_nm  text;
  v_merchant_adr text;
  v_txn_id       bigint;
  v_method       public.split_method;
begin
  -- amounts ---------------------------------------------------------------
  perform private.assert_money(p_total, 'total');
  perform private.assert_money(v_tax, 'tax', true);
  perform private.assert_money(v_tip, 'tip', true);
  if v_subtotal is not null then
    perform private.assert_money(v_subtotal, 'subtotal', true);
  end if;
  if p_occurred_on is null then
    raise exception 'date is required' using errcode = '22023';
  end if;

  -- payer and wallet --------------------------------------------------------
  if p_paid_by is null or not private.can_split_with(p_paid_by) then
    raise exception 'the payer must be you or one of your friends' using errcode = '22023';
  end if;
  if p_paid_by = v_uid then
    if p_account_id is null then
      raise exception 'choose the wallet you paid from' using errcode = '22023';
    end if;
    v_acc := private.own_active_account(p_account_id, v_uid);
    v_currency := v_acc.currency;
  else
    if p_account_id is not null then
      raise exception 'no wallet is used when a friend paid' using errcode = '22023';
    end if;
    select home_currency into v_currency from public.profiles where user_id = v_uid;
  end if;

  if p_category_id is not null and not private.category_visible(p_category_id) then
    raise exception 'category % not found', p_category_id using errcode = '22023';
  end if;

  -- items or an equal split -------------------------------------------------
  if jsonb_typeof(v_items) <> 'array' then
    raise exception 'items must be a JSON array' using errcode = '22023';
  end if;

  if jsonb_array_length(v_items) > 0 then
    v_method := 'by_item';
    for v_item in select value from jsonb_array_elements(v_items) loop
      if jsonb_typeof(v_item) <> 'object'
         or coalesce(btrim(v_item ->> 'name'), '') = ''
         or jsonb_typeof(v_item -> 'unit_price') is distinct from 'number'
         or (v_item ? 'quantity' and jsonb_typeof(v_item -> 'quantity') <> 'number')
         or jsonb_typeof(v_item -> 'shared_with') is distinct from 'array'
         or jsonb_array_length(v_item -> 'shared_with') = 0 then
        raise exception 'each item needs a name, a numeric unit_price and a non-empty shared_with list'
          using errcode = '22023';
      end if;
      if (v_item ->> 'unit_price')::numeric <> round((v_item ->> 'unit_price')::numeric, 2) then
        raise exception 'item prices must have at most 2 decimals' using errcode = '22023';
      end if;
      if coalesce((v_item ->> 'quantity')::numeric, 1) <= 0 then
        raise exception 'item quantity must be greater than 0' using errcode = '22023';
      end if;
      if (v_item ->> 'ocr_confidence') is not null
         and (v_item ->> 'ocr_confidence')::numeric not between 0 and 100 then
        raise exception 'ocr_confidence must be between 0 and 100' using errcode = '22023';
      end if;
    end loop;

    select sum(round(coalesce((e ->> 'quantity')::numeric, 1) * (e ->> 'unit_price')::numeric, 2))
      into v_items_sum
    from jsonb_array_elements(v_items) as e;

    if v_subtotal is null then
      v_subtotal := v_items_sum;
    elsif v_subtotal <> v_items_sum then
      raise exception 'items add up to %, but the subtotal is %', v_items_sum, v_subtotal using errcode = '22023';
    end if;
    if v_subtotal <= 0 then
      raise exception 'items must add up to more than 0' using errcode = '22023';
    end if;

    select array_agg(distinct u::uuid) into v_people
    from jsonb_array_elements(v_items) as e,
         jsonb_array_elements_text(e -> 'shared_with') as u;
  else
    v_method := 'equal';
    v_people := coalesce(p_split_with, array[v_uid]);
    select array_agg(distinct u) into v_people from unnest(v_people) as u where u is not null;
    if v_people is null then
      raise exception 'split with at least one person' using errcode = '22023';
    end if;
  end if;

  if v_subtotal is not null and v_subtotal + v_tax + v_tip <> p_total then
    raise exception 'subtotal % + tax % + tip % does not equal total %', v_subtotal, v_tax, v_tip, p_total
      using errcode = '22023';
  end if;

  foreach v_person in array v_people loop
    if not private.can_split_with(v_person) then
      raise exception 'you can only split with yourself, your friends and your group members'
        using errcode = '22023';
    end if;
  end loop;
  if v_uid <> p_paid_by and not (v_uid = any (v_people)) then
    raise exception 'you must be the payer or one of the people sharing the expense' using errcode = '22023';
  end if;

  -- attachment ----------------------------------------------------------------
  if p_attachment_id is not null and not exists (
       select 1 from public.attachments
       where attachment_id = p_attachment_id and uploaded_by = v_uid
         and (transaction_id is null or transaction_id = p_txn_id)) then
    raise exception 'attachment % not found', p_attachment_id using errcode = '22023';
  end if;

  -- merchant (found or created) ----------------------------------------------
  if p_merchant is not null and jsonb_typeof(p_merchant) = 'object'
     and coalesce(btrim(p_merchant ->> 'name'), '') <> '' then
    v_merchant_nm  := btrim(p_merchant ->> 'name');
    v_merchant_adr := nullif(btrim(p_merchant ->> 'address'), '');
    insert into public.merchants (name, normalized_name, address)
    values (v_merchant_nm, private.normalize_merchant(v_merchant_nm), v_merchant_adr)
    on conflict (normalized_name, address) do nothing;
    select merchant_id into v_merchant_id from public.merchants
    where normalized_name = private.normalize_merchant(v_merchant_nm)
      and address is not distinct from v_merchant_adr;
  end if;

  -- the transaction row -------------------------------------------------------
  if p_txn_id is null then
    insert into public.transactions (
      txn_type, paid_by, created_by, occurred_on, merchant_id, category_id, description,
      subtotal, tax_amount, tip_amount, total_amount, currency)
    values (
      'expense', p_paid_by, v_uid, p_occurred_on, v_merchant_id, p_category_id, nullif(btrim(p_description), ''),
      v_subtotal, v_tax, v_tip, p_total, v_currency)
    returning transaction_id into v_txn_id;
  else
    v_txn_id := p_txn_id;
    delete from public.transaction_items where transaction_id = v_txn_id;   -- item_splits cascade
    delete from public.expense_splits    where transaction_id = v_txn_id;
    delete from public.ledger_entries    where transaction_id = v_txn_id;
    update public.transactions
    set paid_by = p_paid_by, occurred_on = p_occurred_on, merchant_id = v_merchant_id,
        category_id = p_category_id, description = nullif(btrim(p_description), ''),
        subtotal = v_subtotal, tax_amount = v_tax, tip_amount = v_tip, total_amount = p_total,
        currency = v_currency
    where transaction_id = v_txn_id;
  end if;

  -- items and who shares them (input) ----------------------------------------
  if v_method = 'by_item' then
    with src as (
      select x.ord::int as ord, x.e
      from jsonb_array_elements(v_items) with ordinality as x(e, ord)
    ),
    ins as (
      insert into public.transaction_items
        (transaction_id, position, name, quantity, unit_price, category_id, source, ocr_confidence)
      select v_txn_id, src.ord, btrim(src.e ->> 'name'),
             coalesce((src.e ->> 'quantity')::numeric, 1),
             (src.e ->> 'unit_price')::numeric,
             case when private.category_visible((src.e ->> 'category_id')::bigint)
                  then (src.e ->> 'category_id')::bigint end,
             case when src.e ? 'ocr_confidence' and src.e ->> 'ocr_confidence' is not null
                  then 'ocr'::public.item_source else 'manual'::public.item_source end,
             (src.e ->> 'ocr_confidence')::numeric
      from src
      returning item_id, position
    )
    insert into public.item_splits (item_id, user_id)
    select distinct ins.item_id, u::uuid
    from ins
    join src on src.ord = ins.position
    cross join lateral jsonb_array_elements_text(src.e -> 'shared_with') as u;

    -- weight per person = their equal part of each item they share
    select array_agg(w.user_id order by w.user_id), array_agg(w.weight order by w.user_id)
      into v_people, v_weights
    from (
      select x.user_id, sum(x.part) as weight
      from (
        select s.user_id, i.line_total / count(*) over (partition by i.item_id) as part
        from public.transaction_items i
        join public.item_splits s on s.item_id = i.item_id
        where i.transaction_id = v_txn_id
      ) x
      group by x.user_id
    ) w;
  else
    select array_agg(1::numeric) into v_weights from unnest(v_people);
  end if;

  -- each person's rounded share (output) --------------------------------------
  if exists (select 1 from private.largest_remainder(p_total, v_people, v_weights) lr where lr.share < 0) then
    raise exception 'discounts make someone''s share negative' using errcode = '22023';
  end if;
  insert into public.expense_splits (transaction_id, user_id, share_amount, split_method)
  select v_txn_id, lr.user_id, lr.share, v_method
  from private.largest_remainder(p_total, v_people, v_weights) lr;

  -- money leaves the payer's wallet only when the caller paid -----------------
  if p_paid_by = v_uid then
    insert into public.ledger_entries (transaction_id, account_id, amount) values
      (v_txn_id, v_acc.account_id, -p_total),
      (v_txn_id, private.external_account_id(), p_total);
  end if;

  if p_attachment_id is not null then
    update public.attachments set transaction_id = v_txn_id where attachment_id = p_attachment_id;
  end if;

  return v_txn_id;
end $$;

revoke execute on function private.save_expense(bigint, date, uuid, bigint, jsonb, bigint, numeric,
  numeric, numeric, numeric, jsonb, uuid[], bigint, text) from public;

create function public.create_expense(
  p_occurred_on   date,
  p_paid_by       uuid,
  p_account_id    bigint,   -- payer's wallet; NULL when a friend paid
  p_merchant      jsonb,    -- {"name": "...", "address": "..."} or NULL
  p_category_id   bigint,
  p_subtotal      numeric,
  p_tax           numeric,
  p_tip           numeric,
  p_total         numeric,
  p_items         jsonb,    -- [{"name", "quantity", "unit_price", "ocr_confidence", "category_id", "shared_with": [uuid, ...]}]
  p_split_with    uuid[],   -- used only when p_items is empty: equal split of the total
  p_attachment_id bigint,   -- NULL if no receipt
  p_description   text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  return private.save_expense(null, p_occurred_on, p_paid_by, p_account_id, p_merchant, p_category_id,
    p_subtotal, p_tax, p_tip, p_total, p_items, p_split_with, p_attachment_id, p_description);
end $$;

create function public.update_expense(
  p_transaction_id bigint,
  p_occurred_on    date,
  p_paid_by        uuid,
  p_account_id     bigint,
  p_merchant       jsonb,
  p_category_id    bigint,
  p_subtotal       numeric,
  p_tax            numeric,
  p_tip            numeric,
  p_total          numeric,
  p_items          jsonb,
  p_split_with     uuid[],
  p_attachment_id  bigint,
  p_description    text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
begin
  perform 1 from public.transactions
  where transaction_id = p_transaction_id and txn_type = 'expense' and created_by = v_uid
  for update;
  if not found then
    raise exception 'expense % not found or not created by you', p_transaction_id using errcode = '42501';
  end if;
  return private.save_expense(p_transaction_id, p_occurred_on, p_paid_by, p_account_id, p_merchant,
    p_category_id, p_subtotal, p_tax, p_tip, p_total, p_items, p_split_with, p_attachment_id, p_description);
end $$;

create function public.delete_expense(p_transaction_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
begin
  perform 1 from public.transactions
  where transaction_id = p_transaction_id and txn_type = 'expense' and created_by = v_uid
  for update;
  if not found then
    raise exception 'expense % not found or not created by you', p_transaction_id using errcode = '42501';
  end if;
  -- keep the photos: they become unlinked attachments the uploader can delete
  update public.attachments set transaction_id = null where transaction_id = p_transaction_id;
  delete from public.transactions where transaction_id = p_transaction_id;
end $$;

-- ---------------------------------------------------------------------------
-- Transfers and settlements
-- ---------------------------------------------------------------------------
create function public.create_transfer(
  p_from_account bigint,
  p_to_account   bigint,
  p_amount       numeric,
  p_occurred_on  date default current_date,
  p_note         text default null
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
  return v_txn;
end $$;

-- Record a repayment between the caller and a friend. The caller is either
-- side: paying a friend (p_from_user = me) or recording a friend's payment to
-- them (p_to_user = me). The caller's side moves through p_account_id. The
-- friend's side lands in (or leaves) their default wallet; a guest has no
-- wallets, so their side is the External account. The amount cannot exceed
-- what p_from_user currently owes p_to_user.
create function public.settle_up(
  p_from_user   uuid,
  p_to_user     uuid,
  p_amount      numeric,
  p_account_id  bigint,
  p_occurred_on date default current_date
) returns bigint
language plpgsql security definer set search_path = '' as $$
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
    where user_id = v_other and is_default and not is_archived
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
end $$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.create_account_type(text, public.account_nature, text),
  public.create_wallet(text, bigint, numeric, numeric, text, date),
  public.rename_account(bigint, text),
  public.set_default_account(bigint),
  public.archive_account(bigint),
  public.create_expense(date, uuid, bigint, jsonb, bigint, numeric, numeric, numeric, numeric, jsonb, uuid[], bigint, text),
  public.update_expense(bigint, date, uuid, bigint, jsonb, bigint, numeric, numeric, numeric, numeric, jsonb, uuid[], bigint, text),
  public.delete_expense(bigint),
  public.create_transfer(bigint, bigint, numeric, date, text),
  public.settle_up(uuid, uuid, numeric, bigint, date)
from public, anon;

grant execute on function
  public.create_account_type(text, public.account_nature, text),
  public.create_wallet(text, bigint, numeric, numeric, text, date),
  public.rename_account(bigint, text),
  public.set_default_account(bigint),
  public.archive_account(bigint),
  public.create_expense(date, uuid, bigint, jsonb, bigint, numeric, numeric, numeric, numeric, jsonb, uuid[], bigint, text),
  public.update_expense(bigint, date, uuid, bigint, jsonb, bigint, numeric, numeric, numeric, numeric, jsonb, uuid[], bigint, text),
  public.delete_expense(bigint),
  public.create_transfer(bigint, bigint, numeric, date, text),
  public.settle_up(uuid, uuid, numeric, bigint, date)
to authenticated;
