-- Categories become fully per-user and flat (no subcategories).
--
-- Before: built-in rows (user_id NULL) shared by everyone, with subcategories
-- (Food > Groceries ...), plus each user's own rows. A user could not rename or
-- delete a built-in one.
-- After: every registered user owns a copy of a short default list, created at
-- sign-up, and can add, rename or delete any of them. Deleting a category
-- leaves its expenses and items uncategorized (on delete set null).
--
-- Existing data is carried over:
--   * each registered profile gets the default list (unless it already has a
--     top-level category with that name);
--   * a reference to a built-in category moves to the expense creator's copy
--     of it, and a built-in subcategory maps to the copy of its parent
--     (Groceries -> Food);
--   * a user's own subcategories become top-level; when that collides with a
--     name the user already has (case-insensitive), references move to the
--     surviving row and the duplicate is deleted.

-- ---------------------------------------------------------------------------
-- The default list, used at sign-up and for existing users below.
-- ---------------------------------------------------------------------------
create function private.seed_default_categories(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.categories (user_id, name, icon)
  select p_user, d.name, d.icon
  from (values
    ('Food', 'utensils'), ('Transport', 'car'), ('Shopping', 'bag'),
    ('Bills', 'receipt'), ('Entertainment', 'film'), ('Health', 'heart'),
    ('Travel', 'plane'), ('Other', 'dots')
  ) as d(name, icon)
  where not exists (
    select 1 from public.categories c
    where c.user_id = p_user and lower(c.name) = lower(d.name));
$$;
revoke execute on function private.seed_default_categories(uuid) from public;

-- ---------------------------------------------------------------------------
-- Carry existing data over
-- ---------------------------------------------------------------------------
select private.seed_default_categories(user_id) from public.profiles where not is_guest;

-- Built-in category -> the owner's copy of its top-level name.
create temporary table category_remap (
  old_id  bigint not null,
  user_id uuid   not null,
  new_id  bigint not null,
  primary key (old_id, user_id)
) on commit drop;

-- (Prefer the user's top-level row, then the oldest, as the dedupe below does.)
insert into category_remap (old_id, user_id, new_id)
select distinct on (b.category_id, u.user_id) b.category_id, u.user_id, own.category_id
from public.categories b
left join public.categories bp on bp.category_id = b.parent_id
cross join public.profiles u
join public.categories own
  on own.user_id = u.user_id and lower(own.name) = lower(coalesce(bp.name, b.name))
where b.user_id is null and not u.is_guest
order by b.category_id, u.user_id, (own.parent_id is not null), own.category_id;

-- A user's own categories that collide once flattened: keep one per
-- (user, lower(name)), preferring a top-level row, then the oldest.
insert into category_remap (old_id, user_id, new_id)
select c.category_id, c.user_id, k.keep_id
from public.categories c
join (
  select distinct on (user_id, lower(name)) user_id, lower(name) as lname, category_id as keep_id
  from public.categories
  where user_id is not null
  order by user_id, lower(name), (parent_id is not null), category_id
) k on k.user_id = c.user_id and k.lname = lower(c.name)
where c.user_id is not null and c.category_id <> k.keep_id;

-- Expenses and items belong to their creator's categories (create_expense
-- only ever accepted built-in or the creator's own).
update public.transactions t
set category_id = m.new_id
from category_remap m
where t.category_id = m.old_id and m.user_id = t.created_by;

update public.transaction_items i
set category_id = m.new_id
from category_remap m, public.transactions t
where t.transaction_id = i.transaction_id
  and i.category_id = m.old_id and m.user_id = t.created_by;

-- Anything still pointing at a row about to disappear (only possible through
-- hand-written data) is left uncategorized rather than blocking the migration.
update public.transactions set category_id = null
where category_id in (select old_id from category_remap)
   or category_id in (select category_id from public.categories where user_id is null);
update public.transaction_items set category_id = null
where category_id in (select old_id from category_remap)
   or category_id in (select category_id from public.categories where user_id is null);

-- Flatten, then remove duplicates and every built-in row. The old
-- (user_id, parent_id, name) constraint would reject the intermediate state.
alter table public.categories drop constraint categories_user_id_parent_id_name_key;
update public.categories set parent_id = null where parent_id is not null;
delete from public.categories where category_id in (select old_id from category_remap where old_id <> new_id)
                                 and user_id is not null;
delete from public.categories where user_id is null;

-- ---------------------------------------------------------------------------
-- Schema: owned, flat, unique per user (case-insensitive)
-- ---------------------------------------------------------------------------
drop policy "read built-in and own categories" on public.categories;
drop policy "users add own categories"         on public.categories;
drop policy "users rename own categories"      on public.categories;
drop policy "users delete own categories"      on public.categories;

drop view public.v_my_expenses;                         -- reads parent_id; rebuilt below
alter table public.categories drop column parent_id;   -- also drops its index and the old unique constraint
alter table public.categories alter column user_id set not null;
drop index public.categories_user_id_idx;
create unique index categories_user_id_name_key on public.categories (user_id, lower(name));

-- Deleting a category uncategorizes what used it.
alter table public.transactions drop constraint transactions_category_id_fkey,
  add constraint transactions_category_id_fkey
  foreign key (category_id) references public.categories(category_id) on delete set null;
alter table public.transaction_items drop constraint transaction_items_category_id_fkey,
  add constraint transaction_items_category_id_fkey
  foreign key (category_id) references public.categories(category_id) on delete set null;

create policy "owners read categories" on public.categories
  for select to authenticated using (user_id = (select auth.uid()));

create policy "owners add categories" on public.categories
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "owners rename categories" on public.categories
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "owners delete categories" on public.categories
  for delete to authenticated using (user_id = (select auth.uid()));

-- parent_id left the column list with the column; re-state the grant for clarity.
grant insert (user_id, name, icon), update (name, icon), delete on public.categories to authenticated;

-- Only the caller's own categories can be put on an expense now.
create or replace function private.category_visible(p_category bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.categories c
    where c.category_id = p_category and c.user_id = (select auth.uid()));
$$;

-- ---------------------------------------------------------------------------
-- New users get the default list
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- display_name from user metadata is only a label, never used for authorization.
  insert into public.profiles (user_id, display_name, email)
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), 'User'),
    new.email
  );
  perform private.seed_default_categories(new.id);
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- The expense view lost parent_category_name (no subcategories any more)
-- ---------------------------------------------------------------------------
create view public.v_my_expenses with (security_invoker = true) as
select t.transaction_id,
       t.occurred_on,
       t.description,
       m.name             as merchant_name,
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
left join public.merchants m   on m.merchant_id = t.merchant_id
left join public.categories c  on c.category_id = t.category_id
join public.profiles payer     on payer.user_id = t.paid_by
where t.txn_type = 'expense'
  and (s.user_id is not null or t.paid_by = (select auth.uid()));

revoke all on public.v_my_expenses from anon;
grant select on public.v_my_expenses to authenticated;
