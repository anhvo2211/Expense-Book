-- An expense can happen at more than one place.
--
-- transactions.merchant_id (one place) becomes a junction table,
-- transaction_places, ordered by position. Existing merchants move over as
-- position 0 and the column is dropped, so a place is stored only once.
--
-- create_expense / update_expense keep their signatures: p_merchant now takes
-- either one place {"name", "address"} or an array of them.

create table public.transaction_places (
  transaction_id bigint not null references public.transactions(transaction_id) on delete cascade,
  merchant_id    bigint not null references public.merchants(merchant_id),
  position       int    not null default 0 check (position >= 0),
  primary key (transaction_id, merchant_id)
);
-- (transaction_id, ...) is covered by the primary key; policies and joins from
-- the merchant side need the reverse.
create index transaction_places_merchant_id_idx on public.transaction_places (merchant_id, transaction_id);

alter table public.transaction_places enable row level security;
revoke all on public.transaction_places from anon;
revoke insert, update, delete, truncate, references, trigger on public.transaction_places from authenticated;
grant select on public.transaction_places to authenticated;

create policy "parties read transaction places" on public.transaction_places
  for select to authenticated using (private.is_party(transaction_id));

insert into public.transaction_places (transaction_id, merchant_id, position)
select transaction_id, merchant_id, 0 from public.transactions where merchant_id is not null;

-- A merchant is visible when it is a place of a transaction the caller can see.
create or replace function private.can_see_merchant(p_merchant bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.transaction_places tp
    where tp.merchant_id = p_merchant and private.is_party(tp.transaction_id));
$$;

-- The view depends on transactions.merchant_id; rebuild it on the new table.
drop view public.v_my_expenses;
alter table public.transactions drop column merchant_id;   -- also drops its index

create view public.v_my_expenses with (security_invoker = true) as
select t.transaction_id,
       t.occurred_on,
       t.description,
       (select string_agg(m.name, ', ' order by tp.position, m.name)
        from public.transaction_places tp
        join public.merchants m on m.merchant_id = tp.merchant_id
        where tp.transaction_id = t.transaction_id) as place_names,
       t.category_id,
       c.name             as category_name,
       t.total_amount,
       t.currency,
       coalesce(s.share_amount, 0)::numeric(12,2) as my_share,
       t.paid_by,
       payer.display_name as paid_by_name,
       t.paid_by = (select auth.uid()) as i_paid,
       t.created_by,
       exists (select 1 from public.attachments a where a.transaction_id = t.transaction_id) as has_receipt,
       (select count(*) from public.expense_splits x where x.transaction_id = t.transaction_id)::int as people_count
from public.transactions t
left join public.expense_splits s
  on s.transaction_id = t.transaction_id and s.user_id = (select auth.uid())
left join public.categories c  on c.category_id = t.category_id
join public.profiles payer     on payer.user_id = t.paid_by
where t.txn_type = 'expense'
  and (s.user_id is not null or t.paid_by = (select auth.uid()));

revoke all on public.v_my_expenses from anon;
grant select on public.v_my_expenses to authenticated;

-- ---------------------------------------------------------------------------
-- save_expense: places (one or many) and per-item discounts.
-- Same signature as before, so create_expense / update_expense need no change.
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
        raise exception 'each item needs a name, a numeric unit_price and a non-empty shared_with list'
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
        (transaction_id, position, name, quantity, unit_price, discount_amount, category_id, source, ocr_confidence)
      select v_txn_id, src.ord, btrim(src.e ->> 'name'),
             coalesce((src.e ->> 'quantity')::numeric, 1),
             (src.e ->> 'unit_price')::numeric,
             coalesce((src.e ->> 'discount')::numeric, 0),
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

    -- weight per person = their equal part of each item they share (after discount)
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

comment on function public.create_expense(date, uuid, bigint, jsonb, bigint, numeric, numeric, numeric, numeric, jsonb, uuid[], bigint, text) is
  'p_merchant: one place {"name","address"} or an array of them. p_items[].discount: amount off that item.';
