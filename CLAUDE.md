# CLAUDE.md

Guidance for Claude Code when working in this repository. `design.md` holds the full design (data model, flows, RPC functions, queries, performance results); this file holds the rules to follow while coding. `README.md` is the public overview.

## Project

A mobile spending tracker built as a data engineering portfolio project. The database is the focus.

Built:

- Email sign-up with a 6-digit code, then first-run setup (accounts and their current balances)
- Accounts: built-in and custom types, each an asset or a liability; default wallet; budgets
- Home dashboard: net worth, month spent / earned / net, spending by category (pie chart)
- Calendar of spending, income and transfers, with a day sheet and a searchable month list
- Expenses with receipt photos, one or more places and a category; income; transfers between in-app accounts (not real bank accounts)
- Receipt scanning: OCR fills an editable items table, each item is the user's alone or split equally / by quantity / by amount with friends, the user picks who paid, then an overview before Save
- Friends (guest profiles, just a name), places, per-user categories, an owe/owed list with settle up

Not built yet: analytics on a star schema, the ETL pipeline (`backend/etl/` does not exist yet) and the Insights tab.

## Stack

| Layer | Choice |
| --- | --- |
| Mobile app | React Native + Expo SDK 58 (TypeScript, expo-router), `@supabase/supabase-js` |
| Web build | Vercel (`frontend/vercel.json`: `npx expo export -p web`, output `dist`) |
| Database | Supabase Postgres 17 (migrations in `backend/supabase/migrations`) |
| Auth | Supabase Auth with 6-digit email codes (`backend/supabase/templates/`); `public.profiles` mirrors `auth.users` |
| Files | Supabase Storage, private bucket `receipts` |
| Server logic | Postgres functions (RPC) for writes; Supabase Edge Function `scan-receipt` (Deno, `@supabase/server`) for OCR |
| OCR | OCR.space API, called from the Edge Function |
| DB tests | pgTAP in `backend/supabase/tests`, run with `supabase test db` |
| ETL (later) | Python 3.12 in `backend/etl/` |

The repository is split into `frontend/` (the Expo app) and `backend/` (everything that runs on or against Supabase). There is no separate API server: the app reads tables and views through the Supabase client and writes through RPC functions. The only contract between the two halves is the database API, captured in the generated `frontend/src/types/database.ts`.

## Repository layout

```
.
├── CLAUDE.md
├── README.md
├── design.md
├── frontend/                     # Expo app; run app commands from here
│   ├── .env.example              # EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY
│   ├── vercel.json               # web deploy
│   ├── design/mockups.html       # original screen mockups; theme colours come from them
│   └── src/
│       ├── app/                  # expo-router routes: thin re-exports of feature screens
│       ├── features/             # auth, home, accounts, calendar, expenses, income, places,
│       │                         # scan, transfer, balances (owe/owed, friends, person)
│       ├── lib/                  # supabase.ts (the only place the client is created), money, dates, useAsync
│       ├── ui/                   # theme.ts (colours, SERIES palette) and components.tsx
│       └── types/database.ts     # GENERATED from the backend, do not edit by hand
└── backend/                      # run supabase commands from here
    └── supabase/
        ├── config.jsonc
        ├── migrations/           # timestamped SQL, append-only
        ├── tests/                # pgTAP, one numbered file per area
        ├── seed.sql              # demo users Alice and Bob (password123) and Alice's guest Carol
        ├── templates/            # auth email templates (6-digit code)
        ├── functions/scan-receipt/  # Storage -> OCR.space -> ocr_raw + draft (index.ts, parse.ts, parse_test.ts)
        └── perf/                 # volume.sql (~400k transactions) and bench.sql
```

## Commands

```bash
# Backend: run from backend/
# Local stack (needs Docker Desktop running; if `docker` is not found, add ~/.docker/bin to PATH)
supabase start                    # Postgres, Auth, Storage, Studio (http://127.0.0.1:54323)
supabase db reset                 # rebuild local DB from migrations + seed.sql
supabase test db                  # run pgTAP tests
supabase db lint                  # lint SQL functions
supabase db advisors              # security and performance checks

# Schema changes
supabase migration new <snake_case_name> </dev/null   # it reads SQL from stdin when stdin is not a terminal
supabase gen types typescript --local > ../frontend/src/types/database.ts   # the frontend's contract

# Edge Function
supabase functions serve --env-file supabase/functions/.env   # see supabase/functions/.env.example
docker run --rm -v "$PWD/supabase/functions/scan-receipt:/app" -w /app denoland/deno test --allow-net=jsr.io parse_test.ts

# Performance (local database only; `supabase db reset` afterwards restores the seed data)
docker exec -i supabase_db_Expense-Book psql -U postgres -d postgres < supabase/perf/volume.sql
docker exec -i supabase_db_Expense-Book psql -U postgres -d postgres < supabase/perf/bench.sql

# Remote (only when explicitly asked)
supabase db push
supabase functions deploy scan-receipt
supabase secrets set OCR_SPACE_API_KEY=...

# Frontend: run from frontend/ (copy .env.example to .env first)
npx expo start                    # i / a / w for iOS, Android, web
npx tsc --noEmit && npx expo lint
npx expo install <package>        # not npm install: picks SDK-compatible versions
```

## Database rules (most important)

**Migrations**
- Change the schema only with a new migration (`supabase migration new`). Never edit a migration that has already been applied or pushed.
- After any schema change, run `supabase db reset`, then `supabase test db`, then regenerate the TypeScript types. A change is not done until all three pass.

**Naming and types**
- Tables use plural `snake_case`. Primary keys are `<singular>_id bigint generated always as identity`, except `profiles.user_id`, which is the `auth.users` uuid for registered users and a random uuid for guests.
- Every user reference is a `uuid` foreign key to `public.profiles(user_id)`. A profile is either a registered user or a guest (`is_guest`, owned by `guest_owner`), so `profiles.user_id` has no FK to `auth.users`; triggers keep the two in step.
- Money is `numeric(12,2)`. Never use `float`, `real` or `double precision` for money.
- Do money arithmetic in SQL. The app displays amounts and does not calculate them; if it ever must (validation before Save), use integer cents.
- `occurred_on` is a `date` in the user's local time (it drives the calendar). Audit columns are `timestamptz`.
- Use enums for closed sets (`txn_type`, `account_nature`, `split_method`, and so on), and keep raw OCR output as `jsonb` in `attachments.ocr_raw` only.
- Account types are rows in `account_types` (built-in rows have `user_id` NULL, plus each user's custom types), not an enum, because users can add their own. Categories are per user (`categories.kind` is expense or income), seeded on sign-up.

**Invariants: never bypass these**
- **Ledger:** the `ledger_entries` rows of one transaction sum to 0 (a deferred constraint trigger checks this). A balance is always `sum(amount)`; there is no balance column.
- **Expense splits:** every expense has at least one `expense_splits` row (a personal expense has one row for the payer), and its rows sum to `total_amount`.
- **Items:** `transaction_items` sum to `subtotal` (deferred trigger), and for a split item the `item_splits.share` values must add up as `private.item_parts` checks.
- **Totals:** `subtotal + tax_amount + tip_amount = total_amount` when `subtotal` is set.
- **Assets and liabilities:** every account type is `asset` or `liability`. Built-ins: Cash, Debit Card and Saving are assets; Credit Card and Owe are liabilities.
  - A liability's ledger balance is negative (money owed), so net worth is just `sum(amount)` over all of a user's accounts.
  - Never store flipped signs or use `abs()` in stored data. Flip the sign only for display.
  - Paying a credit card bill or repaying an Owe account is a `transfer`, never an `expense`, so spending is not counted twice. Income is never spending.
  - Accounts are never archived or hidden (archiving was removed), so no account can hide debt.
- **Debts are derived** from `expense_splits` minus `settlements` (`v_pairwise_balances`). Never store a "who owes whom" total.
- **`item_splits` is the input** (who shares each item, and how). **`expense_splits` is the output** (each person's rounded share, frozen at save). Shares are rounded by largest remainder so they sum exactly to the total.
- **Derived, not stored:** whether first-run setup is needed (the user owns no accounts) and budget progress are computed, not kept in columns.

**Writes go through RPC functions**
- Money writes (`create_wallets`, `create_wallet`, `create_expense`, `update_expense`, `delete_expense`, `create_income`, `create_transfer`, `settle_up`, `set_budget`, ...) are PL/pgSQL functions, so each one runs in a single database transaction. `preview_expense_shares` uses the same SQL as `create_expense`.
- Clients get `select` policies on money tables but no direct `insert`/`update`/`delete` policies. The only direct writes from the app are the user's own `categories`, their own `profiles` row, and inserting/deleting their own unlinked `attachments` (receipt uploads), each limited by RLS.
- Because clients have no write policies on money tables, money-writing RPC functions are `security definer`. Each one must:
  - `set search_path = ''` and use schema-qualified names
  - check `(select auth.uid())` and validate every input itself (ownership, positive amounts, same currency)
  - `revoke execute ... from public, anon` and `grant execute ... to authenticated`
- Read-only helpers are `security invoker`, except the small `private.*` helpers used inside policies to avoid RLS recursion, and the invariant trigger functions, which must see rows RLS would hide.
- Generated types make RPC arguments without a SQL default required and non-null. Give optional arguments a `default`.

**Row Level Security**
- Enable RLS on every new table in the same migration that creates it, and add a pgTAP test proving another user cannot read it.
- In policies, write `(select auth.uid())`, not bare `auth.uid()`, so Postgres evaluates it once per query.
- Policies never call a boolean function per row (`using (private.is_party(id))`): use the set helpers, `id in (select private.my_txn_ids())` / `user_id in (select private.my_people())`. This removed N+1 plans that made lists 100x to 8,000x slower (`design.md` 10.4).
- Index every column a policy or join filters on (for example `expense_splits(user_id, transaction_id)`).
- Views exposed to clients use `with (security_invoker = true)` so RLS still applies, and start from the caller's set (`private.my_txn_ids()`) rather than scanning everyone's rows.
- The `analytics` schema, once built, is never exposed through the API.

**Performance work**
- Before claiming a query is faster, show `explain (analyze, buffers)` output from before and after on the generated large dataset (`backend/supabase/perf/`), run as `authenticated` so RLS applies, and record the numbers in `design.md` section 10.4.

## Security

- The publishable (anon) key is the only key allowed in the app. The secret (service_role) key and the OCR.space API key live only in Edge Function secrets (and later the ETL environment).
- Never commit `.env` files or keys. `.env.example` lists variable names only.
- The `receipts` bucket is private. Object paths are `{user_id}/{uuid}.jpg`, the storage policy checks that the first folder equals `auth.uid()`, and the app shows images through signed URLs (`createSignedUrls` for several at once).

## App conventions

- TypeScript strict mode. Use the generated `Database` types for every query and RPC call.
- Keep each feature in its own folder under `src/features/<feature>` with its screens and queries; routes in `src/app/` only re-export screens.
- Call RPCs as `supabase.rpc('create_expense', {...})`; do not chain several inserts from the app.
- Avoid N+1 round trips: use one embedded select or one RPC per screen where possible, and run independent requests in parallel.
- Scan flow is Review → Share → Overview. Show OCR results as an editable table, highlight cells below `LOW_CONFIDENCE` (90, in `frontend/src/features/scan/draft.tsx`), and block Next while items + tax + tip do not equal the total. Nothing is written until Save on the Overview step.
- Totals and shares come from SQL (`get_home_summary`, `get_month_stats`, `get_category_breakdown`, `get_calendar_month`, `get_budget_progress`, `preview_expense_shares`). Do not add money up in TypeScript.
- Colours come from `src/ui/theme.ts`. A category keeps its chart colour from `SERIES`, assigned by category id, never cycled. Spending is red with "-", income green with "+", transfers neutral.
- The frontend never imports backend code. It depends only on the generated `Database` types and the Edge Function's JSON response (mirrored as `ReceiptDraft` in `frontend/src/features/scan/draft.tsx`).

## Python (backend/etl/, later)

- Python 3.12, type hints, `ruff` for linting.
- Connect with the read-only `etl_reader` role through the connection string in `ETL_DATABASE_URL`.
- Extraction is incremental (`updated_at > watermark`, with the watermark stored in `analytics.etl_runs`).
- Data-quality checks run before every load, and a failed check fails the run. Never load partial data.

## Definition of done

1. Migration added (if the schema changed), `supabase db reset` succeeds, `supabase test db` passes.
2. New tables have RLS and a cross-user test; new RPC functions have tests for success and for rejecting bad input.
3. TypeScript types regenerated, and `npx tsc --noEmit && npx expo lint` passes.
4. `design.md` updated if the schema, a flow or an invariant changed; `README.md` updated if a user-facing feature changed.

## Do not

- Edit applied migrations, or change the database by hand in Studio without a migration.
- Store balances, debt totals or budget progress in a column.
- Use floats for money.
- Put the secret key or the OCR API key in the app.
- Run `supabase db push`, deploy functions, or touch the remote project unless explicitly asked.
