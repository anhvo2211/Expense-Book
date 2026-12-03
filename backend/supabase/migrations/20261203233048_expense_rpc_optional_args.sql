-- Give the optional arguments of create_expense / update_expense defaults.
-- Generated TypeScript types mark RPC arguments without a default as
-- required and non-null, so callers could not omit p_account_id (a friend
-- paid), p_attachment_id (no receipt) and so on. The positional order is
-- unchanged; required values (p_total included) are still validated inside
-- private.save_expense. Existing grants are kept by create or replace.

create or replace function public.create_expense(
  p_occurred_on   date,
  p_paid_by       uuid,
  p_account_id    bigint  default null,   -- payer's wallet; NULL when a friend paid
  p_merchant      jsonb   default null,   -- {"name": "...", "address": "..."}
  p_category_id   bigint  default null,
  p_subtotal      numeric default null,
  p_tax           numeric default 0,
  p_tip           numeric default 0,
  p_total         numeric default null,   -- required: validated in save_expense
  p_items         jsonb   default '[]',   -- [{"name", "quantity", "unit_price", "ocr_confidence", "category_id", "shared_with": [uuid, ...]}]
  p_split_with    uuid[]  default null,   -- used only when p_items is empty: equal split of the total
  p_attachment_id bigint  default null,
  p_description   text    default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  return private.save_expense(null, p_occurred_on, p_paid_by, p_account_id, p_merchant, p_category_id,
    p_subtotal, p_tax, p_tip, p_total, p_items, p_split_with, p_attachment_id, p_description);
end $$;

create or replace function public.update_expense(
  p_transaction_id bigint,
  p_occurred_on    date,
  p_paid_by        uuid,
  p_account_id     bigint  default null,
  p_merchant       jsonb   default null,
  p_category_id    bigint  default null,
  p_subtotal       numeric default null,
  p_tax            numeric default 0,
  p_tip            numeric default 0,
  p_total          numeric default null,
  p_items          jsonb   default '[]',
  p_split_with     uuid[]  default null,
  p_attachment_id  bigint  default null,
  p_description    text    default null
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
