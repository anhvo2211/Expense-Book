-- Core 3NF schema for the spending tracker (design.md section 5).
-- Tables, enums, built-in rows and indexes. Invariant triggers, RLS and
-- functions live in the following migrations.

create schema if not exists private;
-- `private` is never exposed through the API. Policies call helpers in it,
-- so the API roles need usage on the schema (execute is granted per function).
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enums (closed sets)
-- ---------------------------------------------------------------------------
create type public.account_nature    as enum ('asset', 'liability');
create type public.txn_type          as enum ('expense', 'income', 'transfer', 'settlement', 'opening');
create type public.split_method      as enum ('equal', 'exact', 'percent', 'by_item');
create type public.attachment_kind   as enum ('receipt', 'item');
create type public.ocr_status        as enum ('none', 'pending', 'done', 'failed');
create type public.item_source       as enum ('manual', 'ocr');
create type public.friendship_status as enum ('pending', 'accepted', 'blocked');

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
-- A profile is either a registered user (user_id = auth.users.id, created by
-- the sign-up trigger) or a guest: a placeholder for a friend who has not
-- signed up, owned by the user who created it. Guests can be split with and
-- can pay, but have no accounts and cannot sign in. Because guest ids do not
-- exist in auth.users there is no foreign key to it; the auth triggers below
-- keep registered profiles in step with auth.users instead.
create table public.profiles (
  user_id       uuid primary key default gen_random_uuid(),
  display_name  text not null check (length(btrim(display_name)) between 1 and 80),
  email         text unique,
  home_currency char(3) not null default 'USD' check (home_currency ~ '^[A-Z]{3}$'),
  is_guest      boolean not null default false,
  guest_owner   uuid references public.profiles(user_id) on delete cascade,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (is_guest = (guest_owner is not null)),
  check (not is_guest or email is null)
);
create index profiles_guest_owner_idx on public.profiles (guest_owner) where is_guest;

create table public.friendships (
  user_id    uuid not null references public.profiles(user_id) on delete cascade,
  friend_id  uuid not null references public.profiles(user_id) on delete cascade,
  status     public.friendship_status not null default 'pending',
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);
-- (user_id, friend_id) is covered by the primary key; the reverse lookup needs its own index.
create index friendships_friend_id_idx on public.friendships (friend_id, user_id);

create table public.groups (
  group_id   bigint generated always as identity primary key,
  name       text not null check (length(btrim(name)) between 1 and 80),
  created_by uuid not null references public.profiles(user_id),
  created_at timestamptz not null default now()
);
create index groups_created_by_idx on public.groups (created_by);

create table public.group_members (
  group_id  bigint not null references public.groups(group_id) on delete cascade,
  user_id   uuid   not null references public.profiles(user_id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_id_idx on public.group_members (user_id, group_id);

-- ---------------------------------------------------------------------------
-- Money containers
-- ---------------------------------------------------------------------------
create table public.account_types (
  account_type_id bigint generated always as identity primary key,
  user_id         uuid references public.profiles(user_id) on delete cascade,  -- NULL = built-in
  name            text not null check (length(btrim(name)) between 1 and 40),
  nature          public.account_nature not null,
  icon            text,
  sort_order      int not null default 100,
  unique nulls not distinct (user_id, name)
);

insert into public.account_types (name, nature, icon, sort_order) values
  ('Cash',        'asset',     'cash',        1),
  ('Debit Card',  'asset',     'card',        2),
  ('Saving',      'asset',     'piggy-bank',  3),
  ('Credit Card', 'liability', 'credit-card', 4),
  ('Owe',         'liability', 'handshake',   5);

create table public.accounts (
  account_id      bigint generated always as identity primary key,
  user_id         uuid references public.profiles(user_id) on delete cascade,  -- NULL = system External account
  account_type_id bigint references public.account_types(account_type_id),     -- NULL only for External
  name            text not null check (length(btrim(name)) between 1 and 60),
  currency        char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  credit_limit    numeric(12,2) check (credit_limit is null or credit_limit > 0),
  is_default      boolean not null default false,
  is_archived     boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique nulls not distinct (user_id, name),
  check ((user_id is null) = (account_type_id is null)),
  check (not (is_default and is_archived))
);
create unique index accounts_one_default on public.accounts (user_id) where is_default;
create index accounts_account_type_id_idx on public.accounts (account_type_id);

-- The single system account that represents "the outside world": money spent
-- at a merchant goes to it, opening balances come from it.
insert into public.accounts (user_id, account_type_id, name) values (null, null, 'External');

create table public.categories (
  category_id bigint generated always as identity primary key,
  user_id     uuid references public.profiles(user_id) on delete cascade,  -- NULL = built-in
  parent_id   bigint references public.categories(category_id),
  name        text not null check (length(btrim(name)) between 1 and 40),
  icon        text,
  unique nulls not distinct (user_id, parent_id, name)
);
create index categories_user_id_idx on public.categories (user_id);
create index categories_parent_id_idx on public.categories (parent_id);

with parents as (
  insert into public.categories (name, icon) values
    ('Food', 'utensils'), ('Transport', 'car'), ('Shopping', 'bag'),
    ('Bills', 'receipt'), ('Entertainment', 'film'), ('Health', 'heart'),
    ('Travel', 'plane'), ('Other', 'dots')
  returning category_id, name
)
insert into public.categories (parent_id, name, icon)
select p.category_id, c.name, c.icon
from parents p
join (values
  ('Food', 'Groceries', 'cart'), ('Food', 'Dining', 'utensils'), ('Food', 'Coffee', 'coffee'),
  ('Transport', 'Fuel', 'fuel'), ('Transport', 'Public transit', 'bus'),
  ('Bills', 'Rent', 'home'), ('Bills', 'Utilities', 'bolt'), ('Bills', 'Phone & internet', 'wifi')
) as c(parent, name, icon) on c.parent = p.name;

create table public.merchants (
  merchant_id     bigint generated always as identity primary key,
  name            text not null,          -- as printed: "TRADER JOE'S #552"
  normalized_name text not null,          -- cleaned: "trader joe's"
  address         text,
  created_at      timestamptz not null default now(),
  unique nulls not distinct (normalized_name, address)
);

-- ---------------------------------------------------------------------------
-- Money events
-- ---------------------------------------------------------------------------
create table public.transactions (
  transaction_id bigint generated always as identity primary key,
  txn_type       public.txn_type not null,
  paid_by        uuid not null references public.profiles(user_id),
  created_by     uuid not null references public.profiles(user_id),
  occurred_on    date not null,                       -- user's local date, drives the calendar
  merchant_id    bigint references public.merchants(merchant_id),
  category_id    bigint references public.categories(category_id),
  group_id       bigint references public.groups(group_id),
  description    text,
  subtotal       numeric(12,2),
  tax_amount     numeric(12,2) not null default 0 check (tax_amount >= 0),
  tip_amount     numeric(12,2) not null default 0 check (tip_amount >= 0),
  total_amount   numeric(12,2) not null check (total_amount > 0),
  currency       char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (subtotal is null or subtotal + tax_amount + tip_amount = total_amount)
);
create index transactions_paid_by_occurred_on_idx on public.transactions (paid_by, occurred_on);
create index transactions_created_by_idx on public.transactions (created_by);
create index transactions_merchant_id_idx on public.transactions (merchant_id);
create index transactions_category_id_idx on public.transactions (category_id);
create index transactions_group_id_idx on public.transactions (group_id);
create index transactions_updated_at_idx on public.transactions (updated_at);

create table public.ledger_entries (
  entry_id       bigint generated always as identity primary key,
  transaction_id bigint not null references public.transactions(transaction_id) on delete cascade,
  account_id     bigint not null references public.accounts(account_id),
  amount         numeric(12,2) not null check (amount <> 0)   -- negative = money out
);
create index ledger_entries_account_id_idx on public.ledger_entries (account_id) include (amount);
create index ledger_entries_transaction_id_idx on public.ledger_entries (transaction_id);

create table public.attachments (
  attachment_id  bigint generated always as identity primary key,
  uploaded_by    uuid not null references public.profiles(user_id),
  transaction_id bigint references public.transactions(transaction_id) on delete cascade, -- NULL until Save
  storage_path   text not null unique,     -- object path in bucket `receipts`: {user_id}/{uuid}.jpg
  kind           public.attachment_kind not null default 'receipt',
  ocr_status     public.ocr_status not null default 'none',
  ocr_raw        jsonb,                    -- full OCR provider response (schema-on-read)
  ocr_error      text,
  uploaded_at    timestamptz not null default now(),
  check (storage_path ~ '^[0-9a-f-]{36}/[^/]+$')
);
create index attachments_uploaded_by_idx on public.attachments (uploaded_by);
create index attachments_transaction_id_idx on public.attachments (transaction_id);
create index attachments_pending_idx on public.attachments (uploaded_at) where ocr_status = 'pending';

create table public.transaction_items (
  item_id        bigint generated always as identity primary key,
  transaction_id bigint not null references public.transactions(transaction_id) on delete cascade,
  position       int not null default 0,
  name           text not null check (length(btrim(name)) between 1 and 120),
  quantity       numeric(10,3) not null default 1 check (quantity > 0),
  unit_price     numeric(12,2) not null,                  -- negative allowed for discounts
  line_total     numeric(12,2) generated always as (round(quantity * unit_price, 2)) stored,
  category_id    bigint references public.categories(category_id),
  source         public.item_source not null default 'manual',
  ocr_confidence numeric(5,2) check (ocr_confidence between 0 and 100)  -- NULL for manual
);
create index transaction_items_transaction_id_idx on public.transaction_items (transaction_id);
create index transaction_items_category_id_idx on public.transaction_items (category_id);

-- ---------------------------------------------------------------------------
-- Sharing
-- ---------------------------------------------------------------------------
create table public.item_splits (            -- input: who shares each item
  item_id bigint not null references public.transaction_items(item_id) on delete cascade,
  user_id uuid   not null references public.profiles(user_id),
  primary key (item_id, user_id)
);
create index item_splits_user_id_idx on public.item_splits (user_id);

create table public.expense_splits (         -- output: each person's rounded share, frozen at save
  transaction_id bigint not null references public.transactions(transaction_id) on delete cascade,
  user_id        uuid   not null references public.profiles(user_id),
  share_amount   numeric(12,2) not null check (share_amount >= 0),
  split_method   public.split_method not null default 'equal',
  primary key (transaction_id, user_id)
);
create index expense_splits_user_id_transaction_id_idx on public.expense_splits (user_id, transaction_id);

create table public.settlements (
  settlement_id  bigint generated always as identity primary key,
  from_user      uuid not null references public.profiles(user_id),
  to_user        uuid not null references public.profiles(user_id),
  amount         numeric(12,2) not null check (amount > 0),
  transaction_id bigint not null unique references public.transactions(transaction_id) on delete cascade,
  created_at     timestamptz not null default now(),
  check (from_user <> to_user)
);
create index settlements_from_user_idx on public.settlements (from_user, to_user);
create index settlements_to_user_idx on public.settlements (to_user, from_user);

-- ---------------------------------------------------------------------------
-- updated_at maintenance (used by incremental extraction later)
-- ---------------------------------------------------------------------------
create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_touch     before update on public.profiles     for each row execute function private.touch_updated_at();
create trigger accounts_touch     before update on public.accounts     for each row execute function private.touch_updated_at();
create trigger transactions_touch before update on public.transactions for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Keep registered profiles in step with auth.users
-- ---------------------------------------------------------------------------
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- display_name from user metadata is only a label, never used for authorization.
  insert into public.profiles (user_id, display_name, email)
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), 'User'),
    new.email
  );
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create function private.handle_user_email_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = new.email where user_id = new.id;
  return new;
end $$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.handle_user_email_change();

create function private.handle_user_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.profiles where user_id = old.id;
  return old;
end $$;

create trigger on_auth_user_deleted
  after delete on auth.users
  for each row execute function private.handle_user_deleted();

revoke execute on function private.touch_updated_at(), private.handle_new_user(),
  private.handle_user_email_change(), private.handle_user_deleted() from public;
