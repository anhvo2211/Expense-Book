-- Split an item by quantity or by amount, not only equally.
--
-- Each item now says how it is split (transaction_items.split_by):
--   equal     everyone on the item gets the same part (as before)
--   quantity  each person says how many units they had; the units add up to the item's quantity
--   amount    each person says how much of the item is theirs; the amounts add up to its line total
-- item_splits.share keeps what the person entered (units or money; NULL for
-- equal). It is still the input: expense_splits stays the frozen, rounded
-- output, with tax and tip shared in proportion to each person's items.
--
-- create_expense / update_expense / preview_expense_shares keep their
-- signatures. In p_items, shared_with may now hold objects:
--   {"split_by": "quantity", "shared_with": [{"user_id": "...", "share": 2}, {"user_id": "...", "share": 1}]}
-- Plain uuid strings still mean an equal split.

create type public.item_split_method as enum ('equal', 'quantity', 'amount');

alter table public.transaction_items
  add column split_by public.item_split_method not null default 'equal';
alter table public.item_splits
  add column share numeric(12,3) check (share is null or share > 0);   -- units or money; NULL when equal

-- ---------------------------------------------------------------------------
-- private.item_parts: validate one item's split and return each person's
-- exact (unrounded) part of its line total. The single place this rule lives,
-- used by save_expense and preview_expense_shares.
-- ---------------------------------------------------------------------------
create function private.item_parts(p_item jsonb)
returns table (user_id uuid, share numeric, part numeric)
language plpgsql immutable set search_path = '' as $$
declare
  v_name   text := coalesce(btrim(p_item ->> 'name'), 'an item');
  v_qty    numeric := coalesce((p_item ->> 'quantity')::numeric, 1);
  v_line   numeric := round(coalesce((p_item ->> 'quantity')::numeric, 1) * (p_item ->> 'unit_price')::numeric, 2)
                      - coalesce((p_item ->> 'discount')::numeric, 0);
  v_method text := coalesce(p_item ->> 'split_by', 'equal');
  v_rows   jsonb := p_item -> 'shared_with';
  v_uids   uuid[];
  v_shares numeric[];
  v_count  int;
  v_sum    numeric;
begin
  if v_method not in ('equal', 'quantity', 'amount') then
    raise exception 'split_by must be equal, quantity or amount' using errcode = '22023';
  end if;
  if jsonb_typeof(v_rows) is distinct from 'array' or jsonb_array_length(v_rows) = 0 then
    raise exception '"%" needs at least one person', v_name using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_rows) r
             where not (jsonb_typeof(r) = 'string'
                        or (jsonb_typeof(r) = 'object' and jsonb_typeof(r -> 'user_id') = 'string'
                            and (not r ? 'share' or jsonb_typeof(r -> 'share') in ('number', 'null'))))) then
    raise exception 'each person on "%" must be a user id or {"user_id", "share"}', v_name using errcode = '22023';
  end if;

  -- a plain string is a user id with no share; an object carries its share
  select array_agg(case jsonb_typeof(r.value) when 'string' then (r.value #>> '{}')::uuid
                                              else (r.value ->> 'user_id')::uuid end order by r.ord),
         array_agg(case when jsonb_typeof(r.value) = 'object' then (r.value ->> 'share')::numeric end order by r.ord)
    into v_uids, v_shares
  from jsonb_array_elements(v_rows) with ordinality as r(value, ord);

  v_count := cardinality(v_uids);
  if (select count(distinct u) from unnest(v_uids) u) <> v_count then
    raise exception '"%" lists the same person twice', v_name using errcode = '22023';
  end if;

  if v_method = 'equal' then
    return query select u, null::numeric, v_line / v_count from unnest(v_uids) u;
    return;
  end if;

  if exists (select 1 from unnest(v_shares) x where x is null or x <= 0) then
    raise exception 'everyone on "%" needs a % greater than 0', v_name, v_method using errcode = '22023';
  end if;
  select sum(x) into v_sum from unnest(v_shares) x;

  if v_method = 'quantity' then
    if exists (select 1 from unnest(v_shares) x where x <> round(x, 3)) then
      raise exception 'quantities on "%" can have at most 3 decimals', v_name using errcode = '22023';
    end if;
    if v_sum <> v_qty then
      raise exception 'the quantities on "%" add up to %, but its quantity is %', v_name, v_sum, v_qty using errcode = '22023';
    end if;
    return query select t.u, t.x, v_line * t.x / v_qty from unnest(v_uids, v_shares) as t(u, x);
  else
    if exists (select 1 from unnest(v_shares) x where x <> round(x, 2)) then
      raise exception 'amounts on "%" can have at most 2 decimals', v_name using errcode = '22023';
    end if;
    if v_sum <> v_line then
      raise exception 'the amounts on "%" add up to %, but the item is %', v_name, v_sum, v_line using errcode = '22023';
    end if;
    return query select t.u, t.x, t.x from unnest(v_uids, v_shares) as t(u, x);
  end if;
end $$;
revoke execute on function private.item_parts(jsonb) from public;
grant execute on function private.item_parts(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- save_expense: items carry split_by and per-person shares.
-- Same signature, so create_expense / update_expense need no change.
-- ---------------------------------------------------------------------------
create or replace function private.save_expense(
  p_txn_id        bigint,
  p_occurred_on   date,
  p_paid_by       uuid,
  p_account_id    bigint,
  p_merchant      jsonb,    -- {"name", "address"} or [{"name", "address"}, ...] or NULL
  p_category_id   bigint,
  p_subtotal      numeric,
  p_tax           numeric,
  p_tip           numeric,
  p_total         numeric,
  p_items         jsonb,    -- [{"name", "quantity", "unit_price", "discount", "ocr_confidence", "category_id", "shared_with"}]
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
  v_places       jsonb;
  v_subtotal     numeric := p_subtotal;
  v_items_sum    numeric;
  v_currency     text;
  v_acc          public.accounts;
  v_people       uuid[];
  v_weights      numeric[];
  v_person       uuid;
  v_item         jsonb;
  v_gross        numeric;
  v_discount     numeric;
  v_place        record;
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

  -- places --------------------------------------------------------------------
  v_places := case jsonb_typeof(p_merchant)
                when 'object' then jsonb_build_array(p_merchant)
                when 'array'  then p_merchant
                else '[]'::jsonb
              end;
  if p_merchant is not null and jsonb_typeof(p_merchant) not in ('object', 'array', 'null') then
    raise exception 'places must be an object or an array of objects' using errcode = '22023';
  end if;
  if jsonb_array_length(v_places) > 10 then
    raise exception 'an expense can have at most 10 places' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_places) e where jsonb_typeof(e) <> 'object') then
    raise exception 'each place must be an object with a name' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_places) e
             where length(btrim(e ->> 'name')) > 120 or length(btrim(e ->> 'address')) > 200) then
    raise exception 'place names are at most 120 characters and addresses 200' using errcode = '22023';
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
         or (v_item ? 'discount' and jsonb_typeof(v_item -> 'discount') not in ('number', 'null'))
         or jsonb_typeof(v_item -> 'shared_with') is distinct from 'array'
         or jsonb_array_length(v_item -> 'shared_with') = 0 then
        raise exception 'each item needs a name, a numeric unit_price and at least one person in shared_with'
          using errcode = '22023';
      end if;
      if (v_item ->> 'unit_price')::numeric <> round((v_item ->> 'unit_price')::numeric, 2) then
        raise exception 'item prices must have at most 2 decimals' using errcode = '22023';
      end if;
      if coalesce((v_item ->> 'quantity')::numeric, 1) <= 0 then
        raise exception 'item quantity must be greater than 0' using errcode = '22023';
      end if;
      v_gross    := round(coalesce((v_item ->> 'quantity')::numeric, 1) * (v_item ->> 'unit_price')::numeric, 2);
      v_discount := coalesce((v_item ->> 'discount')::numeric, 0);
      perform private.assert_money(v_discount, 'item discount', true);
      if v_discount > greatest(v_gross, 0) then
        raise exception 'the discount on "%" is more than its price', btrim(v_item ->> 'name') using errcode = '22023';
      end if;
      perform 1 from private.item_parts(v_item);   -- validates split_by and shared_with
      if (v_item ->> 'ocr_confidence') is not null
         and (v_item ->> 'ocr_confidence')::numeric not between 0 and 100 then
        raise exception 'ocr_confidence must be between 0 and 100' using errcode = '22023';
      end if;
    end loop;

    select sum(round(coalesce((e ->> 'quantity')::numeric, 1) * (e ->> 'unit_price')::numeric, 2)
               - coalesce((e ->> 'discount')::numeric, 0))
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

    select array_agg(distinct p.user_id) into v_people
    from jsonb_array_elements(v_items) as e,
         private.item_parts(e) as p;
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

  -- the transaction row -------------------------------------------------------
  if p_txn_id is null then
    insert into public.transactions (
      txn_type, paid_by, created_by, occurred_on, category_id, description,
      subtotal, tax_amount, tip_amount, total_amount, currency)
    values (
      'expense', p_paid_by, v_uid, p_occurred_on, p_category_id, nullif(btrim(p_description), ''),
      v_subtotal, v_tax, v_tip, p_total, v_currency)
    returning transaction_id into v_txn_id;
  else
    v_txn_id := p_txn_id;
    delete from public.transaction_items  where transaction_id = v_txn_id;   -- item_splits cascade
    delete from public.expense_splits     where transaction_id = v_txn_id;
    delete from public.ledger_entries     where transaction_id = v_txn_id;
    delete from public.transaction_places where transaction_id = v_txn_id;
    update public.transactions
    set paid_by = p_paid_by, occurred_on = p_occurred_on,
        category_id = p_category_id, description = nullif(btrim(p_description), ''),
        subtotal = v_subtotal, tax_amount = v_tax, tip_amount = v_tip, total_amount = p_total,
        currency = v_currency
    where transaction_id = v_txn_id;
  end if;

  -- places (each found or created), in the order given; blanks are skipped ----
  for v_place in
    select e.value as place, e.ord - 1 as position
    from jsonb_array_elements(v_places) with ordinality as e(value, ord)
    where coalesce(btrim(e.value ->> 'name'), '') <> ''
  loop
    v_merchant_nm  := btrim(v_place.place ->> 'name');
    v_merchant_adr := nullif(btrim(v_place.place ->> 'address'), '');
    insert into public.merchants (name, normalized_name, address)
    values (v_merchant_nm, private.normalize_merchant(v_merchant_nm), v_merchant_adr)
    on conflict (normalized_name, address) do nothing;
    select merchant_id into v_merchant_id from public.merchants
    where normalized_name = private.normalize_merchant(v_merchant_nm)
      and address is not distinct from v_merchant_adr;
    insert into public.transaction_places (transaction_id, merchant_id, position)
    values (v_txn_id, v_merchant_id, v_place.position)
    on conflict (transaction_id, merchant_id) do nothing;   -- the same place twice counts once
  end loop;

  -- items and who shares them (input) ----------------------------------------
  if v_method = 'by_item' then
    with src as (
      select x.ord::int as ord, x.e
      from jsonb_array_elements(v_items) with ordinality as x(e, ord)
    ),
    ins as (
      insert into public.transaction_items
        (transaction_id, position, name, quantity, unit_price, discount_amount, category_id, source, ocr_confidence, split_by)
      select v_txn_id, src.ord, btrim(src.e ->> 'name'),
             coalesce((src.e ->> 'quantity')::numeric, 1),
             (src.e ->> 'unit_price')::numeric,
             coalesce((src.e ->> 'discount')::numeric, 0),
             case when private.category_visible((src.e ->> 'category_id')::bigint)
                  then (src.e ->> 'category_id')::bigint end,
             case when src.e ? 'ocr_confidence' and src.e ->> 'ocr_confidence' is not null
                  then 'ocr'::public.item_source else 'manual'::public.item_source end,
             (src.e ->> 'ocr_confidence')::numeric,
             coalesce(src.e ->> 'split_by', 'equal')::public.item_split_method
      from src
      returning item_id, position
    )
    insert into public.item_splits (item_id, user_id, share)
    select ins.item_id, p.user_id, p.share
    from ins
    join src on src.ord = ins.position
    cross join lateral private.item_parts(src.e) as p;

    -- weight per person = their part of each item they share (after discount):
    -- an equal part, or in proportion to the quantity or amount they took
    select array_agg(w.user_id order by w.user_id), array_agg(w.weight order by w.user_id)
      into v_people, v_weights
    from (
      select p.user_id, sum(p.part) as weight
      from jsonb_array_elements(v_items) as e,
           private.item_parts(e) as p
      group by p.user_id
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

-- ---------------------------------------------------------------------------
-- preview_expense_shares: the same weights as save_expense (same signature).
-- ---------------------------------------------------------------------------
create or replace function public.preview_expense_shares(
  p_total      numeric,
  p_items      jsonb  default '[]',   -- same shape as create_expense.p_items
  p_split_with uuid[] default null    -- equal split when there are no items
) returns table (user_id uuid, share numeric)
language plpgsql security invoker set search_path = '' as $$
declare
  v_items   jsonb := coalesce(p_items, '[]'::jsonb);
  v_people  uuid[];
  v_weights numeric[];
begin
  perform private.assert_money(p_total, 'total');
  if jsonb_typeof(v_items) <> 'array' then
    raise exception 'items must be a JSON array' using errcode = '22023';
  end if;

  if jsonb_array_length(v_items) > 0 then
    if exists (
      select 1 from jsonb_array_elements(v_items) e
      where jsonb_typeof(e -> 'unit_price') is distinct from 'number'
         or (e ? 'quantity' and jsonb_typeof(e -> 'quantity') <> 'number')
         or (e ? 'discount' and jsonb_typeof(e -> 'discount') not in ('number', 'null'))) then
      raise exception 'each item needs a numeric unit_price' using errcode = '22023';
    end if;

    select array_agg(w.uid order by w.uid), array_agg(w.weight order by w.uid)
      into v_people, v_weights
    from (
      select p.user_id as uid, sum(p.part) as weight
      from jsonb_array_elements(v_items) as e,
           private.item_parts(e) as p
      group by p.user_id
    ) w;
  else
    select array_agg(distinct u) into v_people from unnest(p_split_with) u where u is not null;
    if v_people is null then
      v_people := array[(select auth.uid())];
    end if;
    select array_agg(1::numeric) into v_weights from unnest(v_people);
  end if;

  return query select lr.user_id, lr.share from private.largest_remainder(p_total, v_people, v_weights) lr;
end $$;

