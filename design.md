# Spending Tracker: Design

Status: phases 1-4 built, 2026-12-03; sign-up codes, first-run setup, per-user categories, item discounts and multiple places added 2026-12-05. Database: Supabase (Postgres 17 locally). Analytics (section 10) is not built yet.

## 1. Goal

A mobile spending tracker whose real showpiece is the data layer: a normalized Supabase Postgres database with Row Level Security, atomic money functions, and a pipeline that turns app data into a star schema for analytics. Every app feature was picked because it exercises a specific database skill.

| Internship requirement | How this project covers it |
| --- | --- |
| SQL | Calendar totals, balances, who-owes-whom, share calculation with window functions, RLS policies |
| Database / warehouse | Supabase Postgres for the app (OLTP) + an `analytics` star schema (and optionally S3 + Athena) |
| Schema design: normalization, relational vs dimensional | 3NF app schema (section 5), star schema built from it (section 10) |
| Data transformation | OCR.space JSON turned into item rows; nightly OLTP-to-star transform |
| Scripting language | Python for ETL, data quality checks and the fake-data generator |
| JSON/NoSQL vs relational | Raw OCR kept as `jsonb` (schema-on-read); clean rows relational (schema-on-write) |
| AWS (preferred) | Optional analytics path on S3, Lambda, Athena, QuickSight |
| Pipelines / ETL (preferred) | Incremental, scheduled, with data-quality gates |
| Optimizing SQL on large data (preferred) | Millions of generated rows, `explain analyze`, indexes, partitioning |
| Data visualization (preferred) | Dashboard on the star schema |

## 2. Architecture

```mermaid
flowchart LR
  App["Mobile app<br/>React Native + Expo"]
  subgraph Supabase
    Auth["Auth"]
    API["PostgREST API<br/>tables (read) + RPC (write)"]
    DB[("Postgres<br/>public schema, 3NF<br/>RLS on every table")]
    Store["Storage<br/>private bucket: receipts"]
    Fn["Edge Function<br/>scan-receipt"]
    AN[("analytics schema<br/>star schema")]
  end
  TX["OCR.space<br/>parse/image API"]
  ETL["Optional AWS path<br/>Python on Lambda, S3 Parquet, Athena"]
  Dash["Dashboard<br/>Metabase or QuickSight"]

  App --> Auth
  App --> API --> DB
  App -- "upload photo" --> Store
  App -- "invoke" --> Fn
  Fn --> Store
  Fn --> TX
  Fn -- "ocr_raw + draft items" --> DB
  DB -- "pg_cron nightly ELT" --> AN
  DB -. "read-only role" .-> ETL
  AN --> Dash
  ETL --> Dash
```

| Component | Choice | Notes |
| --- | --- | --- |
| Mobile | React Native + Expo, `supabase-js` | One codebase for iOS and Android |
| Auth | Supabase Auth | A trigger creates the `profiles` row on sign-up |
| API | Supabase PostgREST | Clients read tables; all money writes go through RPC functions |
| Database | Supabase Postgres | Migrations in `backend/supabase/migrations`, tests with pgTAP |
| Files | Supabase Storage | Private bucket; signed URLs for display |
| OCR | Edge Function calling the OCR.space API | `OCR_SPACE_API_KEY` stored as an Edge Function secret |
| Analytics | `analytics` schema refreshed by `pg_cron`; optional AWS pipeline | `analytics` is not exposed through the API |

## 3. App flow

```mermaid
flowchart TD
  S[Sign up / Log in] --> V[Enter 6-digit<br/>email code] --> W[First-run setup<br/>accounts + current balances] --> H[Home<br/>net worth, month total, debts]
  AC[Accounts tab] --> AT[Custom types<br/>asset or liability]
  AC --> T
  H --> C[Calendar] --> D[Day view] --> E[Expense detail]
  H --> A[Add expense] --> SC[Scan receipt - optional] --> RV[Review items] --> SH[Share items] --> WP[Who paid? Save]
  T[Transfer] --> PA[Pick accounts] --> CF[Confirm]
  H --> O[Owe / Owed] --> PD[Person detail] --> SU[Settle up]
  H --> I[Insights] --> BC[By category] --> TR[Trends]
```

| Flow | What the user does | What the database does |
| --- | --- | --- |
| Sign up | Email + password, then types the 6-digit code from the confirmation email (no link to click) | Supabase Auth sends `{{ .Token }}` (templates in `backend/supabase/templates/`); the app calls `verifyOtp({ type: 'email' })`. Trigger inserts `profiles` and the user's default categories |
| First-run setup | Shown while the user owns no accounts at all. Starts with a Cash and a Debit Card box; "+ Add account" adds an empty box. Each box picks a category (account type) and has its own name, which defaults to the category's name, plus the amount in it now (required, 0 allowed). A "+" in any box adds a new category (name, asset or liability) that is then offered in every box; only categories some account uses are saved. Add account uses the same picker | `create_wallets` calls `create_wallet` for each in one database transaction: an `accounts` row plus an `opening` transaction against the system External account. Whether setup is needed is derived (no accounts), not stored |
| Categories | Adds, renames or deletes any category, the defaults included | Direct writes to `categories`, limited by RLS to the user's own rows; deleting one sets `category_id` to NULL on its expenses and items |
| Home | The net worth card (net worth, total assets, total liabilities), then the dashboard for the current month: Spent (red), Earned (green), Net, Per day, change vs last month, number of expenses, biggest expense, top place, and spending by category as a pie chart (react-native-svg; slice angles from the percentages SQL returns, 2px white gaps) with a legend row per category: swatch, name, amount and share. Top 5 categories, the rest folded into "Other" (gray, last). A category keeps its color whatever its rank or month (validated categorical palette, `SERIES` in `ui/theme.ts`, assigned by category id, never cycled). The avatar opens the account menu: who is signed in (email), Places, Categories, Friends, and Log out | Net worth query (section 8) |
| Budgets (Accounts tab) | Monthly budgets: one for all spending and/or one per expense category. Each shows spent of budget, a progress bar, and what is left (red with "Over by" when exceeded). "+ Add budget" picks All spending or a category and an amount; setting one that exists changes it; tap to edit, press and hold to remove | `set_budget`, `delete_budget`, `get_budget_progress` |
| Friends | A friend is just a name (no account, no request to accept). Stored as a guest profile only the user can see | `add_guest` RPC |
| Places | Names of the restaurants and stores the user has had expenses at, most recent first; searchable | `v_my_places` |
| Income | Amount, where it came from (one of the user's income categories, picked from chips, with "+ Add" for a new one), an optional note, date, the account it went into, optional receipt photo (scanning it fills in empty fields) | `create_income` RPC: 1 transaction + 2 ledger entries (account +X, External -X); never spending |
| Accounts (own tab) | Lists asset and liability accounts with balances; starts transfers; adds, renames or archives accounts; creates custom types, each marked asset or liability | `create_wallet`, `create_account_type`, `archive_account` (only at zero balance) |
| Add expense | Amount, one or more places, category, wallet, date (prefilled when started from a calendar day), optional scan and split | `create_expense` RPC: 1 transaction, items, item splits, expense splits, ledger entries, all in one database transaction |
| Calendar | Month grid with no shading (no month-total box; the month's spending is on Home). Saving an expense, income or transfer started here returns to the calendar, which shows it. Each day shows its spending in red ("-30.00"), its income in green ("+1250.50"), and a black "0.00" when money was transferred between accounts that day, all to 2 decimals. Tapping a day opens a bottom sheet with "+ Log transaction" and every transaction of that day; "+ Log transaction" asks Expense, Income or Transfer, each dated that day. Expense starts the scan flow (take or choose a receipt photo, or enter items by hand); Income and Transfer have an optional receipt photo. In the lists, expenses are red with "-", income green with "+", transfers neutral. Below the grid, the whole month's transactions, grouped by day, with a search over place, description, category, account, payer, type and amount (search only filters rows; amounts come from SQL) | Read-only: calendar query (section 8) and `v_my_transactions` |
| Transfer | Pick from and to account (own accounts), amount, note, date, optional receipt photo. Paying a credit card bill or repaying an Owe account is a transfer | `create_transfer` RPC: 1 transaction + 2 ledger entries (-X, +X); not counted as spending |
| Owe / Owed | List of people with net amounts; tap a person; Settle up | Reads `v_my_friends` / `v_my_balances`; `settle_up` RPC records a settlement in either direction (section 7) |
| Insights (later) | Category breakdown and trends | Reads the `analytics` schema through a `security definer` RPC that only returns the caller's rows |

## 4. Scan and split flow

```mermaid
flowchart LR
  A[Scan receipt] --> B[OCR fills table<br/>store, date, items, tax, total] --> C[Review table<br/>fix low-confidence cells] --> D[Pick people]
  D --> E[Each item: yours by default<br/>add friends, split equally /<br/>by quantity / by amount] --> F[Who paid?<br/>Me / A friend] --> G[Shares computed] --> H[Save]
```

1. **Scan.** The app uploads the photo to `receipts/{user_id}/{uuid}.jpg` and inserts an `attachments` row (`transaction_id` is NULL until Save, `ocr_status = 'pending'`). The Review screen shows the photo; when items are entered by hand, it offers to take or choose one, uploaded the same way. Save (`create_expense` with `p_attachment_id`) links the photo to the expense, whose detail screen shows it through a signed URL.
2. **OCR.** The app shrinks the photo to 1280 px wide (JPEG 0.6, under OCR.space's 1 MB free-tier limit), uploads it, and calls the `scan-receipt` Edge Function with the `attachment_id`. The function downloads the image, calls OCR.space, saves the full response to `attachments.ocr_raw`, and returns a draft: merchant name and address, date, subtotal, tax, tip, total and line items, each with a confidence score (section 9).
3. **Review.** The draft is shown as an editable table (name, quantity, price each, discount). The scanned store becomes the first place; the user can add more. Cells below 90% confidence are highlighted (`LOW_CONFIDENCE` in `frontend/src/features/scan/draft.tsx`). Next is blocked until items + tax + tip = total (checked in integer cents).
4. **Share items.** Every item starts as the user's alone (not shared). "+ Add friend" on an item adds friends or guests to it (and any person can be removed again).
5. **Split each shared item** (`transaction_items.split_by`): **Equally** among the people on it; **By quantity**, where each person enters how many units they had and the units must add up to the item's quantity (3 beers: Alice 2, Bob 1); or **By amount**, where each person enters how much of the item is theirs and the amounts must add up to its line total after discount. What each person entered is stored in `item_splits.share` (NULL for equal). The app shows what is still missing (checked in integer cents and thousandths of a unit) and blocks Save until every item adds up; the database checks the same rules in `private.item_parts`.
6. **Who paid.** **Me**: the others owe the user, and the user picks the account it was paid from (with balances; the default wallet is preselected). The Review step no longer asks for an account. **A friend**: pick which friend; everyone else, including the user, owes them. This sets `transactions.paid_by`.
7. **Shares.** Each person's share = their items + tax and tip in proportion to their items. The shares are rounded to the cent by largest remainder so they sum exactly to the total. The screen shows them from `preview_expense_shares`, which uses the same SQL as `create_expense`, so the app never does the share arithmetic.
8. **Overview (step 3 of Review / Share / Overview).** Nothing is saved yet. The whole expense is shown laid out like the expense page: date, category, total, who paid and from which account, places, items with who shares each, subtotal/tax/tip, each person's share (from `preview_expense_shares`) and the receipt photo. At the end, **Save** makes one `create_expense` call, which writes everything atomically, then closes the steps and returns to the calendar, which shows it in the grid and the list. **Delete expense** (below Save) discards the draft after a confirmation; nothing reaches the database.

Worked example: Alice shares a Trader Joe's receipt with Bob and Carol.

| Item | Amount ($) | Shared with |
| --- | --- | --- |
| Milk | 4.00 | Alice, Bob, Carol, equally |
| Bananas (5) | 2.00 | Alice, Bob, Carol, equally |
| Shampoo | 9.00 | Alice only (not shared) |
| Chips | 5.00 | Alice, Bob, equally |
| Subtotal / Tax / Total | 20.00 / 1.60 / 21.60 | |

| Person | Items ($) | Tax ($) | Share ($) | Result if Alice paid |
| --- | --- | --- | --- | --- |
| Alice | 13.50 | 1.08 | 14.58 | Paid 21.60 |
| Bob | 4.50 | 0.36 | 4.86 | Owes Alice 4.86 |
| Carol | 2.00 | 0.16 | 2.16 | Owes Alice 2.16 |

Rows written: 1 `attachments` (linked), 1 `merchants` (found or created), 1 `transactions`, 4 `transaction_items`, 9 `item_splits`, 3 `expense_splits`, and 2 `ledger_entries` (Alice Wallet -21.60, External +21.60).

If a friend paid, no ledger entries are written. The expense only creates debts, and money moves later through `settle_up`.

## 5. Data model (public schema, 3NF)

```mermaid
erDiagram
  PROFILES ||--o{ ACCOUNTS : owns
  ACCOUNT_TYPES ||--o{ ACCOUNTS : classifies
  PROFILES ||--o{ ACCOUNT_TYPES : "custom types"
  PROFILES ||--o{ TRANSACTIONS : "paid_by"
  TRANSACTIONS ||--o{ TRANSACTION_PLACES : "where"
  MERCHANTS ||--o{ TRANSACTION_PLACES : "is a place of"
  PROFILES ||--o{ CATEGORIES : owns
  CATEGORIES ||--o{ TRANSACTIONS : categorizes
  GROUPS ||--o{ TRANSACTIONS : "shared in"
  TRANSACTIONS ||--|{ LEDGER_ENTRIES : posts
  ACCOUNTS ||--o{ LEDGER_ENTRIES : "moves money"
  TRANSACTIONS ||--o{ ATTACHMENTS : has
  TRANSACTIONS ||--o{ TRANSACTION_ITEMS : contains
  TRANSACTION_ITEMS ||--o{ ITEM_SPLITS : "shared by"
  TRANSACTIONS ||--|{ EXPENSE_SPLITS : "split into"
  PROFILES ||--o{ EXPENSE_SPLITS : owes
  PROFILES ||--o{ GROUP_MEMBERS : joins
  GROUPS ||--o{ GROUP_MEMBERS : has
  PROFILES ||--o{ FRIENDSHIPS : has
  TRANSACTIONS ||--o| SETTLEMENTS : records
```

### 5.1 Types

```sql
create type public.account_nature    as enum ('asset', 'liability');
create type public.txn_type          as enum ('expense', 'income', 'transfer', 'settlement', 'opening');
create type public.split_method      as enum ('equal', 'exact', 'percent', 'by_item');
create type public.attachment_kind   as enum ('receipt', 'item');
create type public.ocr_status        as enum ('none', 'pending', 'done', 'failed');
create type public.item_source       as enum ('manual', 'ocr');
create type public.friendship_status as enum ('pending', 'accepted', 'blocked');
```

### 5.2 Tables

```sql
-- People ---------------------------------------------------------------
-- A registered user (user_id = auth.users.id) or a guest: a placeholder for
-- someone not on the app yet, owned by the user who created it. Guest ids are
-- not in auth.users, so there is no FK to it; triggers on auth.users insert,
-- update and delete keep registered profiles in step instead.
create table public.profiles (
  user_id       uuid primary key default gen_random_uuid(),
  display_name  text not null,
  email         text unique,
  home_currency char(3) not null default 'USD',
  is_guest      boolean not null default false,
  guest_owner   uuid references public.profiles(user_id) on delete cascade,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (is_guest = (guest_owner is not null)),
  check (not is_guest or email is null)
);

create table public.friendships (
  user_id    uuid not null references public.profiles(user_id) on delete cascade,
  friend_id  uuid not null references public.profiles(user_id) on delete cascade,
  status     public.friendship_status not null default 'pending',
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);

create table public.groups (
  group_id   bigint generated always as identity primary key,
  name       text not null,
  created_by uuid not null references public.profiles(user_id),
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id  bigint not null references public.groups(group_id) on delete cascade,
  user_id   uuid   not null references public.profiles(user_id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- Money containers -----------------------------------------------------
create table public.account_types (
  account_type_id bigint generated always as identity primary key,
  user_id         uuid references public.profiles(user_id) on delete cascade,  -- NULL = built-in
  name            text not null,
  nature          public.account_nature not null,   -- liability balances count against net worth
  icon            text,
  sort_order      int not null default 0,
  unique nulls not distinct (user_id, name)
);

-- built-in types, seeded in the same migration
insert into public.account_types (name, nature, sort_order) values
  ('Cash',        'asset',     1),
  ('Debit Card',  'asset',     2),
  ('Saving',      'asset',     3),
  ('Credit Card', 'liability', 4),
  ('Owe',         'liability', 5);

create table public.accounts (
  account_id      bigint generated always as identity primary key,
  user_id         uuid references public.profiles(user_id) on delete cascade,  -- NULL = system External account
  account_type_id bigint references public.account_types(account_type_id),     -- NULL only for External
  name            text not null,
  currency        char(3) not null default 'USD',
  credit_limit    numeric(12,2) check (credit_limit is null or credit_limit > 0),  -- credit cards only
  is_default      boolean not null default false,
  is_archived     boolean not null default false,
  created_at      timestamptz not null default now(),
  unique nulls not distinct (user_id, name),
  check ((user_id is null) = (account_type_id is null))
);
-- at most one default wallet per user (partial unique index)
create unique index accounts_one_default on public.accounts (user_id) where is_default;

-- Flat and owned: each user gets a copy of the defaults (Food, Transport,
-- Shopping, Bills, Entertainment, Health, Travel, Other) at sign-up and can
-- add, rename or delete any of them. No built-in rows, no subcategories.
create table public.categories (
  category_id bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles(user_id) on delete cascade,
  name        text not null
);
create unique index categories_user_id_name_key on public.categories (user_id, lower(name));

create table public.merchants (
  merchant_id     bigint generated always as identity primary key,
  name            text not null,          -- as printed: "TRADER JOE'S #552"
  normalized_name text not null,          -- cleaned: "trader joe's"
  address         text,
  created_at      timestamptz not null default now(),
  unique nulls not distinct (normalized_name, address)
);

-- Money events ---------------------------------------------------------
create table public.transactions (
  transaction_id bigint generated always as identity primary key,
  txn_type       public.txn_type not null,
  paid_by        uuid not null references public.profiles(user_id),
  created_by     uuid not null references public.profiles(user_id),
  occurred_on    date not null,                       -- user's local date
  category_id    bigint references public.categories(category_id) on delete set null,
  group_id       bigint references public.groups(group_id),
  description    text,
  subtotal       numeric(12,2),
  tax_amount     numeric(12,2) not null default 0 check (tax_amount >= 0),
  tip_amount     numeric(12,2) not null default 0 check (tip_amount >= 0),
  total_amount   numeric(12,2) not null check (total_amount > 0),
  currency       char(3) not null default 'USD',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (subtotal is null or subtotal + tax_amount + tip_amount = total_amount)
);

create table public.ledger_entries (
  entry_id       bigint generated always as identity primary key,
  transaction_id bigint not null references public.transactions(transaction_id) on delete cascade,
  account_id     bigint not null references public.accounts(account_id),
  amount         numeric(12,2) not null check (amount <> 0)   -- negative = money out
);

create table public.attachments (
  attachment_id  bigint generated always as identity primary key,
  uploaded_by    uuid not null references public.profiles(user_id),
  transaction_id bigint references public.transactions(transaction_id) on delete cascade, -- NULL until Save
  storage_path   text not null unique,                    -- receipts/{user_id}/{uuid}.jpg
  kind           public.attachment_kind not null default 'receipt',
  ocr_status     public.ocr_status not null default 'none',
  ocr_raw        jsonb,                                   -- full OCR.space response
  uploaded_at    timestamptz not null default now()
);

create table public.transaction_items (
  item_id        bigint generated always as identity primary key,
  transaction_id bigint not null references public.transactions(transaction_id) on delete cascade,
  name           text not null,
  quantity       numeric(10,3) not null default 1 check (quantity > 0),
  unit_price     numeric(12,2) not null,                  -- as printed; negative for a whole-order discount line
  discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0),  -- taken off this item
  line_total     numeric(12,2) generated always as (round(quantity * unit_price, 2) - discount_amount) stored,
  category_id    bigint references public.categories(category_id) on delete set null,
  source         public.item_source not null default 'manual',
  ocr_confidence numeric(5,2)                             -- 0 to 100, NULL for manual
);

-- Where: an expense can happen at several places, in order.
create table public.transaction_places (
  transaction_id bigint not null references public.transactions(transaction_id) on delete cascade,
  merchant_id    bigint not null references public.merchants(merchant_id),
  position       int    not null default 0,
  primary key (transaction_id, merchant_id)
);

-- Sharing --------------------------------------------------------------
create table public.item_splits (            -- input: who shares each item
  item_id bigint not null references public.transaction_items(item_id) on delete cascade,
  user_id uuid   not null references public.profiles(user_id),
  share   numeric(12,3) check (share is null or share > 0),  -- units (quantity) or money (amount); NULL when equal
  primary key (item_id, user_id)
);

create table public.expense_splits (         -- output: each person's rounded share
  transaction_id bigint not null references public.transactions(transaction_id) on delete cascade,
  user_id        uuid   not null references public.profiles(user_id),
  share_amount   numeric(12,2) not null check (share_amount >= 0),
  split_method   public.split_method not null default 'equal',
  primary key (transaction_id, user_id)
);

create table public.settlements (
  settlement_id  bigint generated always as identity primary key,
  from_user      uuid not null references public.profiles(user_id),
  to_user        uuid not null references public.profiles(user_id),
  amount         numeric(12,2) not null check (amount > 0),
  transaction_id bigint not null unique references public.transactions(transaction_id),
  created_at     timestamptz not null default now(),
  check (from_user <> to_user)
);
```

Sixteen tables. `transaction_places` replaced `transactions.merchant_id` so a place is stored once per expense however many there are. An item discount lives on its item (not as a separate negative line) so whoever shares the item shares its discount. The migrations add a few columns not shown here: `updated_at` on `profiles`, `accounts` and `transactions` (for incremental extraction), `transaction_items.position`, `attachments.ocr_error`, and `categories.icon`. `account_types` is a table rather than an enum because users add their own types. `budgets` (user, optional expense category, monthly `amount numeric(12,2)`, one per user and category, NULL category = all spending) holds only the limit: spending against it is derived from `expense_splits`, never stored. Written only through `set_budget` / `delete_budget`. `categories.kind` (`expense` or `income`) splits each user's categories into two lists; a name is unique per user and kind, expenses accept only expense categories (`private.category_visible`) and `create_income` only income ones. `transaction_items.split_by` (`equal`, `quantity`, `amount`) says how an item is split; `item_splits.share` keeps only what the person entered, not a computed ratio, because each person's part (equal: line / n; quantity: line × units / quantity; amount: the amount) can be derived from it.

### 5.3 Invariants enforced in the database

| Invariant | Mechanism |
| --- | --- |
| Ledger entries of one transaction sum to 0 | Deferred constraint trigger on `ledger_entries` |
| Expense splits sum to `total_amount` (and only expenses have splits) | Deferred constraint triggers on `expense_splits` and `transactions` |
| Items sum to `subtotal` | Deferred constraint trigger on `transaction_items` |
| A settlement row matches a `settlement` transaction of the same amount | Deferred constraint trigger on `settlements` |
| Totals add up | `check (subtotal + tax_amount + tip_amount = total_amount)` |
| One default wallet per user | Partial unique index `accounts_one_default` |
| The External account has no owner and no type | `check ((user_id is null) = (account_type_id is null))` |
| An account uses a built-in type or one of its owner's own types | Checked in `create_wallet` (cross-row rule) |
| The default wallet is an asset account | Checked in `create_wallet` and `set_default_account` |
| Only credit-card-style accounts have a credit limit | Checked in `create_wallet`: `credit_limit` requires a liability type |
| An account is archived only at zero balance | Checked in `archive_account` |
| Transfers stay in one currency | Checked inside `create_transfer` and `settle_up` |

```sql
create function private.check_ledger_balanced() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_txn bigint := coalesce(new.transaction_id, old.transaction_id);
begin
  if (select coalesce(sum(amount), 0) from public.ledger_entries where transaction_id = v_txn) <> 0 then
    raise exception 'ledger entries for transaction % do not sum to 0', v_txn;
  end if;
  return null;
end $$;

create constraint trigger ledger_balanced
  after insert or update or delete on public.ledger_entries
  deferrable initially deferred
  for each row execute function private.check_ledger_balanced();
```

The trigger is deferred, so it runs at commit, after all entries of the transaction exist. The other invariant triggers follow the same pattern. They are `security definer` so that RLS on the calling role (which hides the External account's entries) cannot change the sums they check. pgTAP tests force them with `set constraints all immediate`.

### 5.4 Indexes

```sql
create index on public.transactions (paid_by, occurred_on);
create index on public.transactions (created_by);
create index on public.transactions (merchant_id);
create index on public.ledger_entries (account_id);
create index on public.ledger_entries (transaction_id);
create index on public.expense_splits (user_id, transaction_id);
create index on public.transaction_items (transaction_id);
create index on public.item_splits (user_id);
create index on public.attachments (transaction_id);
create index on public.attachments (uploaded_at) where ocr_status = 'pending';  -- OCR queue
```

At scale (section 10.4), range-partition `transactions` by `occurred_on` month, and measure before and after.

### 5.5 Assets, liabilities and net worth

Every account type is an asset (Cash, Debit Card, Saving) or a liability (Credit Card, Owe), and custom types must pick one.

No special math is needed. In the signed ledger, spending on a liability account pushes its balance below zero, which is exactly the amount owed. So net worth is the sum of all account balances, and liabilities subtract themselves.

| Event | Ledger entries | Debit Card | Credit Card | Owe: Mom | Net worth |
| --- | --- | --- | --- | --- | --- |
| Open accounts | Debit +1,000 / External -1,000; Credit Card -300 / External +300 | 1,000 | -300 | 0 | 700 |
| $50 dinner on the credit card (expense) | Credit Card -50 / External +50 | 1,000 | -350 | 0 | 650 |
| Pay the $350 card bill (transfer) | Debit -350 / Credit Card +350 | 650 | 0 | 0 | 650 |
| Borrow $200 from Mom (transfer) | Owe: Mom -200 / Debit +200 | 850 | 0 | -200 | 650 |

Rules:

- **Spending is counted once.** The dinner counts as spending on the day it happened. Paying the bill is a transfer, so the calendar and analytics never count it again.
- **Display.** The app shows a liability as a positive "owed" amount (`-balance`). For a credit card, available credit = `credit_limit + balance`.
- **Opening balance.** For a liability, the user enters the amount owed as a positive number; `create_wallet` stores it as a negative entry.
- **Friends' debts.** Debts from `v_pairwise_balances` are also receivables and payables. Home shows them on separate lines ("Owed to you", "You owe friends") and includes them in net worth.

## 6. Security

### 6.1 Principles

- RLS is enabled on every table.
- Clients get `select` policies only on money tables. All writes go through `security definer` RPC functions that check `(select auth.uid())` and validate every input.
- Policies use `(select auth.uid())` so Postgres evaluates it once per query instead of once per row.
- Small `private.*` helpers (`security definer`, `search_path = ''`) are used inside policies so that tables which reference each other do not cause infinite RLS recursion.

### 6.2 Policies

```sql
create schema if not exists private;

-- "Every transaction I am a party to", computed once per query (each branch
-- through an index), not a boolean function called once per row.
create function private.my_txn_ids() returns setof bigint
language sql stable security definer set search_path = '' rows 1000 as $$
  select transaction_id from public.transactions   where created_by = (select auth.uid())
  union select transaction_id from public.transactions   where paid_by   = (select auth.uid())
  union select transaction_id from public.expense_splits where user_id   = (select auth.uid())
  union select transaction_id from public.settlements    where from_user = (select auth.uid())
  union select transaction_id from public.settlements    where to_user   = (select auth.uid());
$$;

alter table public.transactions enable row level security;
create policy "parties read transactions" on public.transactions
  for select to authenticated using (transaction_id in (select private.my_txn_ids()));

alter table public.expense_splits enable row level security;
create policy "parties read splits" on public.expense_splits
  for select to authenticated using (transaction_id in (select private.my_txn_ids()));

alter table public.accounts enable row level security;
create policy "owners read accounts" on public.accounts
  for select to authenticated using (user_id = (select auth.uid()));

alter table public.ledger_entries enable row level security;
create policy "owners read their entries" on public.ledger_entries
  for select to authenticated using (
    exists (select 1 from public.accounts a
            where a.account_id = ledger_entries.account_id
              and a.user_id = (select auth.uid())));
```

`transaction_items`, `item_splits`, `attachments`, `settlements`, `transaction_places` and `merchants` follow the same pattern. `profiles` can be read by anyone the user is connected to: `user_id in (select private.my_people())` (themselves, friendship rows either way, their guests, group co-members, and anyone they share an expense or settlement with). Policies never call a per-row boolean function: that was an N+1 inside the database (section 10.4). `private.is_party` and `private.is_connected` still exist as the reference definitions, and pgTAP test 17 checks the set-based policies show exactly what they allow.

### 6.3 Storage

- `receipts` is a private bucket. Object path: `{user_id}/{uuid}.jpg`.
- Insert and select policies on `storage.objects` require `(storage.foldername(name))[1] = (select auth.uid())::text`.
- People who share an expense see its photos through signed URLs created by an RPC that checks `private.is_party`.

## 7. Database functions (RPC)

| Function | Writes | Key checks |
| --- | --- | --- |
| `create_account_type(name, nature, icon)` | account_types | Name unique per user; nature is asset or liability |
| `create_wallets(wallets, occurred_on)` | as `create_wallet`, for each; account_types for a new custom category | Setup and Add account: 1 to 20 wallets, all or nothing; each validated by `create_wallet`. Each element gives `account_type_id`, or `type_name` + `nature`: a name the caller already has (or a built-in, case-insensitive) is reused if the nature matches, otherwise the category is created in the same transaction |
| `create_wallet(name, account_type_id, opening_balance, credit_limit)` | accounts, transactions, ledger_entries | Type is built-in or the caller's own; a liability's opening balance is the amount owed and is stored negative; `credit_limit` only for liabilities; the first asset account becomes the default |
| `archive_account(account_id)` | accounts | Owner only; balance must be 0 |
| `create_expense(...)` | merchants, transactions, transaction_items, item_splits, expense_splits, ledger_entries, attachments link | Caller is the payer or in the split; attachment belongs to caller; totals add up; every person is a friend or group member |
| `create_transfer(from_account, to_account, amount, occurred_on, note, attachment_id)` | transactions, ledger_entries, attachments link | Both accounts owned by caller, same currency, amount > 0; the photo is the caller's and not yet linked |
| `create_income(account_id, amount, occurred_on, description, attachment_id, category_id)` | transactions, ledger_entries, attachments link | Account owned by caller and active, amount > 0; the category is one of the caller's income categories; the photo is the caller's and not yet linked |
| `settle_up(from_user, to_user, amount, account_id, occurred_on)` | transactions, ledger_entries, settlements | Caller is one side; amount is at most what `from_user` owes `to_user` now. The caller's side moves through `account_id`; the friend's side is their default wallet, or the External account for a guest |
| `update_expense(id, ...)` / `delete_expense(id)` | Rewrites items, splits and ledger / deletes | Only the creator. Deleting keeps the photos as unlinked attachments. Editing after a settlement is allowed (still an open question) |
| `rename_account`, `set_default_account` | accounts | Owner only; the default wallet must be an asset |
| `send_friend_request(email)`, `respond_friend_request(requester, accept)` | friendships | An accepted friendship is two rows, one per direction |
| `add_guest(name)`, `merge_guest(guest, friend)` | profiles, friendships; merge rewrites splits, payers, settlements | Guests are visible only to their owner and to people on shared expenses. Merge refuses if guest and friend share an expense |
| `create_group(name, members)` | groups, group_members | Members must be friends or guests |

Read-only helpers (`security invoker`): `get_home_summary(today)`, `get_calendar_month(month)`, `get_month_total(month)`, `get_expenses_with(friend, limit)` (the person screen's shared expenses in one query), `get_category_breakdown(month)`, `get_month_stats(month, today)` and `get_budget_progress(month)` (each budget with spent, remaining and percent used) (the Home dashboard; my share, home currency, top 5 categories plus "Other") and `preview_expense_shares(total, items, split_with)`, plus the views `v_account_balances`, `v_pairwise_balances`, `v_my_balances`, `v_my_expenses`, `v_my_transactions`, `v_my_places` and `v_my_friends`. `get_calendar_month` returns each day's `my_spending` and `my_income` (money in to the caller's accounts from income transactions). `v_my_transactions` lists every transaction the caller is part of, of any type, with `my_amount` (an expense: the caller's share; a transfer: the amount moved; anything else: the net change to the caller's accounts) and `account_names` (the caller's accounts it touched; a transfer reads "From → To"). Home totals count only accounts in the user's home currency, because there is no FX conversion.

`create_expense` signature:

```sql
create function public.create_expense(
  p_occurred_on   date,
  p_paid_by       uuid,
  p_account_id    bigint  default null,  -- payer's wallet; NULL when a friend paid
  p_merchant      jsonb   default null,  -- one place {"name", "address"} or an array of up to 10, in order
  p_category_id   bigint  default null,
  p_subtotal      numeric default null,
  p_tax           numeric default 0,
  p_tip           numeric default 0,
  p_total         numeric default null,  -- required; validated inside
  p_items         jsonb   default '[]',  -- [{"name", "quantity", "unit_price", "discount", "ocr_confidence", "category_id", "split_by", "shared_with": [uuid, ...] or [{"user_id", "share"}, ...]}]
  p_split_with    uuid[]  default null,  -- used only when p_items is empty: equal split of the total
  p_attachment_id bigint  default null,
  p_description   text    default null
) returns bigint            -- new transaction_id
language plpgsql security definer set search_path = '' as $$ ... $$;
-- Defaults exist because generated TypeScript types mark arguments without
-- one as required and non-null.

revoke execute on function public.create_expense from public, anon;
grant  execute on function public.create_expense to authenticated;
```

Share calculation inside `create_expense`: each person's part of each item from `private.item_parts` (equal, by quantity or by amount), tax and tip in proportion, largest-remainder rounding. The sketch below shows the equal case.

```sql
with item_share as (
  select s.user_id,
         i.line_total / count(*) over (partition by i.item_id) as amount
  from public.transaction_items i
  join public.item_splits s on s.item_id = i.item_id
  where i.transaction_id = v_txn_id
),
exact as (
  select user_id, sum(amount) / v_subtotal * v_total as exact_share
  from item_share
  group by user_id
),
floored as (
  select user_id,
         floor(exact_share * 100) / 100               as base_share,
         exact_share * 100 - floor(exact_share * 100) as remainder
  from exact
),
ranked as (
  select f.*,
         row_number() over (order by remainder desc, user_id)  as rnk,
         round((v_total - sum(base_share) over ()) * 100)::int as cents_left
  from floored f
)
insert into public.expense_splits (transaction_id, user_id, share_amount, split_method)
select v_txn_id, user_id,
       base_share + case when rnk <= cents_left then 0.01 else 0 end,
       'by_item'
from ranked;
```

## 8. Core queries

Calendar: my spending per day for one month. Because every expense has splits, this is always my share.

```sql
select t.occurred_on, sum(s.share_amount) as my_spending
from public.transactions t
join public.expense_splits s on s.transaction_id = t.transaction_id
where s.user_id = (select auth.uid())
  and t.txn_type = 'expense'
  and t.occurred_on >= date '2026-12-01'
  and t.occurred_on <  date '2027-01-01'
group by t.occurred_on
order by t.occurred_on;
```

Balances: one row per account, with liabilities shown as a positive amount owed.

```sql
select a.account_id, a.name, t.name as type_name, t.nature,
       coalesce(sum(e.amount), 0) as balance,                        -- signed: liabilities <= 0
       case when t.nature = 'liability'
            then -coalesce(sum(e.amount), 0)
            else  coalesce(sum(e.amount), 0) end as display_amount,  -- "owed" for liabilities
       a.credit_limit + coalesce(sum(e.amount), 0) as available_credit
from public.accounts a
join public.account_types t on t.account_type_id = a.account_type_id
left join public.ledger_entries e on e.account_id = a.account_id
where a.user_id = (select auth.uid()) and not a.is_archived
group by a.account_id, a.name, t.name, t.nature, a.credit_limit
order by t.sort_order, a.name;
```

Net worth for Home. Archived accounts are included, but they always have a zero balance.

```sql
with balances as (
  select t.nature, coalesce(sum(e.amount), 0) as balance
  from public.accounts a
  join public.account_types t on t.account_type_id = a.account_type_id
  left join public.ledger_entries e on e.account_id = a.account_id
  where a.user_id = (select auth.uid())
  group by a.account_id, t.nature
)
select coalesce( sum(balance) filter (where nature = 'asset'),     0) as total_assets,
       coalesce(-sum(balance) filter (where nature = 'liability'), 0) as total_liabilities,
       coalesce( sum(balance), 0)                                     as net_worth
from balances;
```

Who owes whom. `security_invoker` keeps RLS in force for the view.

```sql
create view public.v_pairwise_balances with (security_invoker = true) as
with debts as (
  select s.user_id as debtor, t.paid_by as creditor, s.share_amount as amount
  from public.expense_splits s
  join public.transactions t on t.transaction_id = s.transaction_id
  where t.txn_type = 'expense' and s.user_id <> t.paid_by
  union all
  select to_user, from_user, amount           -- a repayment cancels debt
  from public.settlements
)
select least(debtor, creditor)    as user_a,
       greatest(debtor, creditor) as user_b,
       sum(case when debtor < creditor then amount else -amount end) as a_owes_b
from debts
group by 1, 2
having sum(case when debtor < creditor then amount else -amount end) <> 0;
```

Positive `a_owes_b` means A owes B; negative means B owes A. The app filters with `(select auth.uid()) in (user_a, user_b)`.

## 9. OCR Edge Function (`scan-receipt`)

1. Receives `{ attachment_id, reparse? }` with the user's JWT (`@supabase/server`, `auth: "user"`), and loads the attachment with the user's RLS-scoped client, so RLS confirms ownership.
2. Downloads the image from Storage as the user and sends it to OCR.space (`OCREngine=2`, `isTable=true`, so each receipt line stays on one text line).
3. Saves the full response to `attachments.ocr_raw` and sets `ocr_status = 'done'` (or `'failed'` with `ocr_error`). Clients have no update privilege on attachments, so only this step uses the admin client, and only for the row step 1 proved the caller owns.
4. Parses the text (`parse.ts`, unit-tested in `parse_test.ts`) into a draft: merchant and address, date, subtotal, tax, tip, total and line items (`5 @ 0.40` lines, leading quantities, discounts). All amounts are integer cents.
   - **Discounts.** A discount line ("INSTANT SAVINGS 1.00-", "COUPON", "PRICE CUT", a Costco "/1234567 1.50-" line, or any negative amount) before the subtotal is folded into the item above it as `discount_cents`. One after the subtotal applies to the whole order: it becomes its own negative line and the subtotal is reduced to match. Recaps such as "YOU SAVED 3.00" are ignored, and so is anything after the total (payment echoes).
   - **Codes.** Item names keep only the words: UPC/SKU/PLU digit runs (4+ digits), tokens with 5+ digits, labelled codes ("SKU 123", "#4432") and the one-letter tax/department flags beside them are removed (`stripCodes`). Sizes such as "12OZ" or "1000ML" are kept.
5. Returns the draft to the app. Nothing is written to `transactions` until the user saves.

OCR.space returns no per-word confidence. Each field instead gets a parser confidence (0 to 100) for how sure the parser is that it read the field correctly. Confidence is lowered when a quantity comes from a separate line, a name looks like OCR noise, a decimal comma is used, or the numbers disagree (items ≠ subtotal, subtotal + tax + tip ≠ total). Missing totals are computed and flagged.

Because the raw JSON is kept, `reparse: true` parses the stored `ocr_raw` again without a new OCR call.

## 10. Analytics

### 10.1 Star schema (`analytics` schema, not exposed through the API)

| Table | Type | Grain (one row per...) | Columns |
| --- | --- | --- | --- |
| `fact_expense_share` | Transaction fact | person per expense | `date_key`, `user_key`, `category_key`, `group_key`; `share_amount`, `paid_amount`, `item_count`, `has_receipt` |
| `bridge_expense_place` | Bridge | place per expense | `transaction_id`, `merchant_key`, `position` (an expense can have several places) |
| `fact_account_balance_daily` | Periodic snapshot | account per day | `date_key`, `account_key`; `inflow`, `outflow`, `closing_balance` |
| `fact_receipt_item` | Transaction fact | receipt line | `date_key`, `user_key`, `category_key`, `merchant_key`; `quantity`, `line_total` |
| `dim_account` | Dimension | account | `account_key`, `account_id`, `account_name`, `type_name`, `nature` (asset or liability) |
| `dim_date` | Dimension | day | `date_key` (20261203), `day_of_week`, `is_weekend`, `month`, `quarter`, `year` |
| `dim_user` | Dimension, SCD type 2 | user version | `user_key`, `user_id`, `home_currency`, `valid_from`, `valid_to`, `is_current` |
| `dim_category` | Dimension | category | `category_key`, `category_name`, `user_key` (categories are per user and flat) |
| `dim_merchant` | Dimension | merchant | `merchant_key`, `merchant_id`, `normalized_name`, `address` |
| `dim_group` | Dimension | group | `group_key`, `group_name`, `member_count` |

### 10.2 Pipeline, phase A: in-database ELT

- `analytics.refresh_star()` is a SQL procedure scheduled nightly with `pg_cron`.
- It runs incrementally, using `updated_at > watermark` with watermarks kept in `analytics.etl_runs`.
- It upserts the dimensions (closing changed `dim_user` rows for SCD type 2), then the facts.
- Data-quality checks run first and abort the refresh if any fails:
  - ledger entries sum to 0 per transaction
  - splits sum to the total
  - no orphan keys
  - row counts reconcile with the source

### 10.3 Pipeline, phase B: AWS (covers the AWS and pipeline requirements)

1. A Python job on AWS Lambda, triggered nightly by EventBridge, connects with the read-only `etl_reader` role.
2. It extracts changed rows and lands them in S3 as Parquet, partitioned `year=/month=`.
3. It transforms with pandas (PySpark as a stretch), runs the same quality checks and writes the star tables to S3.
4. Athena queries the tables; QuickSight (or Metabase) draws the dashboard.

### 10.4 Scale and performance

- `etl/generate_fake_data.py` creates about 10,000 users and several million transactions with realistic shapes: weekly grocery runs, monthly rent, shared group expenses.
- For each core query, record `explain (analyze, buffers)` before and after:
  - adding indexes
  - monthly range partitioning of `transactions`
  - RLS helper changes
- Keep the numbers here for the resume.

#### Round 1: N+1 queries and indexes (2026-12-05)

Dataset: `backend/supabase/perf/volume.sql` (local only): 5,054 profiles, 403,408 transactions, 404,989 expense splits, 806,816 ledger entries, 20,000 merchants. The benchmark user has 3,000 expenses over two years (a third shared with 50 friends), 300 transfers and 100 incomes. Queries: `backend/supabase/perf/bench.sql`, run as `authenticated` with the user's JWT so RLS applies. Warm cache; "after" is the median of 3 runs.

| Query (screen) | Before | After | Buffers before → after |
| --- | ---: | ---: | --- |
| Q1 month of transactions (Calendar list) | 3,902 ms | 29 ms | 2,367,643 → 58,803 |
| Q2 day totals (Calendar grid) | 69 ms | 9 ms | 65,852 → 20,799 |
| Q3 `get_home_summary` (Home) | 3,492 ms | 27 ms | 2,865,147 → 91,488 |
| Q4 `v_my_places` (Places) | 4,995 ms | 27 ms | 2,908,320 → 74,319 |
| Q5 `v_my_friends` (Owe/Owed, Friends, Share) | 177,689 ms | 21 ms | 141,991,810 → 78,783 |
| Q6 one expense with splits and items (Expense detail) | 4.4 ms | 7.7 ms | 1,671 → 639 |
| Q7 expenses shared with a friend (Person) | 24 ms | 23 ms | 10,198 → 40,823 |

What the plans showed and what changed (`20261205231733_rls_set_helpers_and_view_rewrites.sql`):

1. **N+1 inside RLS.** Policies called `private.is_party(transaction_id)` and `private.is_connected(user_id)` once per row. Q1 spent 3.8 s in a sequential scan of `profiles` running `is_connected` 5,054 times; Q3 and Q4 scanned all 403k transactions running `is_party` on each. Now `private.my_txn_ids()` and `private.my_people()` return the caller's set once per query and policies test membership (a hashed lookup per row).
2. **N+1 in `v_my_friends`.** The plan re-ran the whole pairwise-balance aggregate once per friend (`loops=50`, 3.5 s each). `v_my_balances` now only aggregates pairs that involve the caller (each side through an index, grouped before the profile lookup), and `v_my_friends` materializes it once.
3. **Views start from my transactions.** `v_my_expenses` and `v_my_transactions` semi-join `private.my_txn_ids()`, so the planner fetches the caller's ~3,400 transactions by primary key instead of scanning everyone's.
4. **Index.** Every foreign key and every column a policy filters on already had an index (checked against `pg_constraint`/`pg_index`). Added `transactions (transaction_id) include (occurred_on, txn_type, paid_by)`: "my splits joined to their transaction's date, type and payer" (Home month spending, calendar totals, balances) becomes an index-only scan, 10.3 ms → 6.9 ms on the month-spending query. Tried and rejected: `expense_splits (user_id, transaction_id) include (share_amount)`, which made the planner rescan all of the caller's splits for every row of Q1 (30 ms → 40 ms).
5. **App round trips.** Expense detail: 4 requests plus one signed-URL request per photo → one embedded select plus one `createSignedUrls` call. Person screen: three sequential requests, one sending every shared transaction id back in the URL → `get_expenses_with(friend)` plus the friend row, in parallel.

Trade-off: a query that touches one row (Q6) now pays the fixed cost of building the caller's sets (~2 ms each), so it got slightly slower; Q7 reads more buffers for the same reason but runs in the same time. Every list and total got 100x to 8,000x faster.

### 10.5 Dashboard

- Net worth over time (assets vs liabilities, from `fact_account_balance_daily` and `dim_account`)
- Spending by category per month
- Top merchants
- Weekday vs weekend
- Spending per group
- Outstanding debts over time

## 11. Build phases

1. **Database first.** Migrations for section 5, invariant triggers, RLS, `create_wallet`, `create_expense` (without items), `create_transfer`, seed data, pgTAP tests.
2. **Core app.** Auth, wallets, add expense, calendar, transfer.
3. **Scan.** Storage upload, `scan-receipt` Edge Function, review table, items.
4. **Sharing.** Friends, groups, item assignment, who paid, owe/owed list, `settle_up`.
5. **Analytics.** Fake-data generator, star schema, pg_cron refresh, dashboard, performance write-up; then the AWS pipeline.

## 12. Open questions

- ~~How to split with people who are not app users.~~ Decided: guest profiles owned by their creator, merged into the real user with `merge_guest` once they join and accept a friend request.
- Should a friend confirm an expense before the debt counts (a `pending` status on `expense_splits`)?
- Can an expense be edited after a settlement has covered part of it?
- Multi-currency expenses: store an exchange rate per transaction, or block mixed currencies? For now an expense takes its wallet's currency, transfers and settlements must stay in one currency, and Home totals count only the home currency.
- `settle_up` lets the creditor record a friend's payment, which also debits the friend's default wallet. Should the friend confirm it first?
