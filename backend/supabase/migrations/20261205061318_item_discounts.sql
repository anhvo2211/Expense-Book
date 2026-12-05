-- Per-item discounts.
--
-- Receipts often print a discount under the item it applies to
-- ("INSTANT SAVINGS 1.50-"). Folding it into the item, rather than keeping it
-- as a separate negative line, means whoever shares the item also shares its
-- discount. The printed price is kept in unit_price and the discount in its
-- own column, so the receipt can still be read back as printed:
--
--   line_total = round(quantity * unit_price, 2) - discount_amount
--
-- A discount that applies to no item in particular (a whole-order coupon) is
-- still a separate line with a negative unit_price.

alter table public.transaction_items
  add column discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0);

alter table public.transaction_items
  alter column line_total set expression as (round(quantity * unit_price, 2) - discount_amount);

-- preview_expense_shares weighs each item by its line total after discount,
-- exactly as save_expense does (same signature, so grants are kept).
create or replace function public.preview_expense_shares(
  p_total      numeric,
  p_items      jsonb  default '[]',   -- same shape as create_expense.p_items
  p_split_with uuid[] default null    -- equal split when there are no items
) returns table (user_id uuid, share numeric)
language plpgsql stable security invoker set search_path = '' as $$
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
         or (e ? 'discount' and jsonb_typeof(e -> 'discount') not in ('number', 'null'))
         or jsonb_typeof(e -> 'shared_with') is distinct from 'array'
         or jsonb_array_length(e -> 'shared_with') = 0) then
      raise exception 'each item needs a numeric unit_price and a non-empty shared_with list'
        using errcode = '22023';
    end if;

    select array_agg(w.uid order by w.uid), array_agg(w.weight order by w.uid)
      into v_people, v_weights
    from (
      select x.uid, sum(x.part) as weight
      from (
        select u.uid::uuid as uid,
               (round(coalesce((e.value ->> 'quantity')::numeric, 1) * (e.value ->> 'unit_price')::numeric, 2)
                 - coalesce((e.value ->> 'discount')::numeric, 0))
                 / count(*) over (partition by e.ordinality) as part
        from jsonb_array_elements(v_items) with ordinality as e(value, ordinality)
        cross join lateral (select distinct s as uid from jsonb_array_elements_text(e.value -> 'shared_with') s) u
      ) x
      group by x.uid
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
