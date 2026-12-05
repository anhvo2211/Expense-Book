-- Income categories: where money comes from (Salary, Refund, Gift...), picked
-- from a list the user can add to, instead of typed every time.
--
-- They live in the same per-user `categories` table, told apart by `kind`.
-- A name only has to be unique within its kind, so "Other" can be both.
-- Expenses only accept expense categories; income only income ones.

create type public.category_kind as enum ('expense', 'income');

alter table public.categories
  add column kind public.category_kind not null default 'expense';

drop index public.categories_user_id_name_key;
create unique index categories_user_id_kind_name_key on public.categories (user_id, kind, lower(name));

grant insert (kind) on public.categories to authenticated;

-- ---------------------------------------------------------------------------
-- Default lists: the expense list as before, plus a short income list.
-- ---------------------------------------------------------------------------
create or replace function private.seed_default_categories(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.categories (user_id, name, icon, kind)
  select p_user, d.name, d.icon, d.kind::public.category_kind
  from (values
    ('Food', 'utensils', 'expense'), ('Transport', 'car', 'expense'), ('Shopping', 'bag', 'expense'),
    ('Bills', 'receipt', 'expense'), ('Entertainment', 'film', 'expense'), ('Health', 'heart', 'expense'),
    ('Travel', 'plane', 'expense'), ('Other', 'dots', 'expense'),
    ('Salary', 'briefcase', 'income'), ('Freelance', 'laptop', 'income'), ('Refund', 'rotate', 'income'),
    ('Gift', 'gift', 'income'), ('Other', 'dots', 'income')
  ) as d(name, icon, kind)
  where not exists (
    select 1 from public.categories c
    where c.user_id = p_user and c.kind = d.kind::public.category_kind and lower(c.name) = lower(d.name));
$$;
revoke execute on function private.seed_default_categories(uuid) from public;

-- Existing users get the income list.
select private.seed_default_categories(user_id) from public.profiles where not is_guest;

-- ---------------------------------------------------------------------------
-- An expense (and its items) may only use the caller's expense categories.
-- Same signature: save_expense keeps calling it.
-- ---------------------------------------------------------------------------
create or replace function private.category_visible(p_category bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.categories c
    where c.category_id = p_category and c.user_id = (select auth.uid()) and c.kind = 'expense');
$$;

-- ---------------------------------------------------------------------------
-- create_income: now with an income category. Adding a parameter changes the
-- signature, so the old one is dropped.
-- ---------------------------------------------------------------------------
drop function public.create_income(bigint, numeric, date, text, bigint);

create function public.create_income(
  p_account_id    bigint,
  p_amount        numeric,
  p_occurred_on   date   default current_date,
  p_description   text   default null,   -- an optional note
  p_attachment_id bigint default null,   -- an uploaded receipt or pay slip photo
  p_category_id   bigint default null    -- where it came from: one of the caller's income categories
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
  if p_category_id is not null and not exists (
       select 1 from public.categories c
       where c.category_id = p_category_id and c.user_id = v_uid and c.kind = 'income') then
    raise exception 'income category % not found', p_category_id using errcode = '22023';
  end if;
  v_acc := private.own_active_account(p_account_id, v_uid);

  insert into public.transactions (txn_type, paid_by, created_by, occurred_on, category_id, description, total_amount, currency)
  values ('income', v_uid, v_uid, coalesce(p_occurred_on, current_date), p_category_id,
          nullif(btrim(p_description), ''), p_amount, v_acc.currency)
  returning transaction_id into v_txn;

  insert into public.ledger_entries (transaction_id, account_id, amount) values
    (v_txn, v_acc.account_id, p_amount),
    (v_txn, private.external_account_id(), -p_amount);

  perform private.link_receipt(p_attachment_id, v_txn, v_uid);
  return v_txn;
end $$;
revoke execute on function public.create_income(bigint, numeric, date, text, bigint, bigint) from public, anon;
grant execute on function public.create_income(bigint, numeric, date, text, bigint, bigint) to authenticated;
