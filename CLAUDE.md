# CLAUDE.md

Guidance for Claude Code when working in this repository. Read `design.md` for the full design; this file holds the rules to follow while coding.

## Project

A mobile spending tracker built as a data engineering portfolio project. The database is the focus. Features:

- Calendar of spending
- Receipt and item photos
- Transfers between in-app wallets (not real bank accounts)
- Receipt scanning: OCR fills an items table, the user shares each item with all, some or no friends, then picks who paid
- An owe/owed list
- Analytics built on a star schema (not built yet; the Insights tab comes with it)

## Stack

| Layer | Choice |
| --- | --- |
| Mobile app | React Native + Expo (TypeScript, expo-router), `@supabase/supabase-js` |
| Database | Supabase Postgres (migrations in `backend/supabase/migrations`) |
| Auth | Supabase Auth; `public.profiles` mirrors `auth.users` |
| Files | Supabase Storage, private bucket `receipts` |
| Server logic | Postgres functions (RPC) for writes; Supabase Edge Functions (Deno/TypeScript, `@supabase/server`) for OCR |
| OCR | OCR.space API, called from the `scan-receipt` Edge Function |
| ETL / scripts | Python 3.12 in `backend/etl/` |
| DB tests | pgTAP in `backend/supabase/tests`, run with `supabase test db` |

The repository is split into `frontend/` (the Expo app) and `backend/` (everything that runs on or against Supabase). There is still no separate API server: the app reads tables through the Supabase client and writes through RPC functions. The only contract between the two halves is the database API, captured in the generated `frontend/src/types/database.ts`.

## Repository layout

```
.
├── CLAUDE.md
├── design.md
├── frontend/                     # Expo app (SDK 58); run app commands from here
│   ├── .env.example              # EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY
│   └── src/
│       ├── app/                  # expo-router routes: thin re-exports of feature screens
│       ├── lib/                  # supabase.ts (the only place the client is created), money, dates, useAsync
│       ├── ui/                   # theme and shared components
│       ├── features/             # auth, home, accounts, calendar, expenses, scan, transfer, balances
│       └── types/database.ts     # GENERATED from the backend, do not edit by hand
└── backend/                      # run supabase commands from here
    ├── supabase/
    │   ├── config.jsonc
    │   ├── migrations/           # timestamped SQL, append-only
    │   ├── seed.sql              # small, readable demo data
    │   ├── functions/scan-receipt/  # Edge Function: Storage -> OCR.space -> ocr_raw + draft (parse.ts, parse_test.ts)
    │   └── tests/                # pgTAP tests, one file per area
    └── etl/                      # (later)
        ├── generate_fake_data.py # Faker-based volume data for performance work
        ├── pipeline/             # extract.py, transform.py, checks.py, load.py, run.py
        └── requirements.txt
```

## Commands

```bash
# Backend: run from backend/
# Local stack (needs Docker Desktop running; if `docker` is not found, add ~/.docker/bin to PATH)
supabase start                    # Postgres, Auth, Storage, Studio
supabase db reset                 # rebuild local DB from migrations + seed.sql
supabase test db                  # run pgTAP tests
supabase db lint                  # lint SQL functions

# Schema changes
supabase migration new <snake_case_name> </dev/null   # it reads SQL from stdin when stdin is not a terminal
supabase gen types typescript --local > ../frontend/src/types/database.ts   # the frontend's contract

# Edge Functions
supabase functions serve --env-file supabase/functions/.env   # see supabase/functions/.env.example
supabase secrets set OCR_SPACE_API_KEY=...
docker run --rm -v "$PWD/supabase/functions/scan-receipt:/app" -w /app denoland/deno test --allow-net=jsr.io parse_test.ts

# Performance (local database only; `supabase db reset` afterwards restores the seed data)
docker exec -i supabase_db_Expense-Book psql -U postgres -d postgres < supabase/perf/volume.sql   # ~400k transactions
docker exec -i supabase_db_Expense-Book psql -U postgres -d postgres < supabase/perf/bench.sql    # explain (analyze, buffers) of the core reads

# Remote (only when asked)
supabase db push                  # apply new migrations to the linked project

# Python (later, from backend/)
cd etl && python -m pipeline.run
python etl/generate_fake_data.py --users 10000 --months 24

# Frontend: run from frontend/ (copy .env.example to .env first)
npx expo start
npx tsc --noEmit && npx expo lint
npx expo install <package>     # not npm install: picks SDK-compatible versions
```

## Database rules (most important)

**Migrations**
- Change the schema only with a new migration (`supabase migration new`). Never edit a migration that has already been applied or pushed.
- After any schema change, run `supabase db reset`, then `supabase test db`, then regenerate the TypeScript types. A change is not done until all three pass.

**Naming and types**
- Tables use plural `snake_case`. Primary keys are `<singular>_id bigint generated always as identity`, except `profiles.user_id`, which is the `auth.users` uuid for registered users and a random uuid for guests.
- Every user reference is a `uuid` foreign key to `public.profiles(user_id)`. A profile is either a registered user or a guest (`is_guest`, owned by `guest_owner`), so `profiles.user_id` has no FK to `auth.users`; triggers keep the two in step.
- Money is `numeric(12,2)`. Never use `float`, `real` or `double precision` for money.
- Do money arithmetic in SQL. The app displays amounts and does not calculate them; if it ever must, use integer cents.
- `occurred_on` is a `date` in the user's local time (it drives the calendar). Audit columns are `timestamptz`.
- Use enums for closed sets (`txn_type`, `account_nature`, `split_method`, and so on), and keep raw OCR output as `jsonb` in `attachments.ocr_raw` only.
- Account types are rows in `account_types` (built-in rows have `user_id` NULL, plus each user's custom types), not an enum, because users can add their own.

**Invariants: never bypass these**
- **Ledger:** the `ledger_entries` rows of one transaction sum to 0 (a deferred constraint trigger checks this). A balance is always `sum(amount)`; there is no balance column.
- **Expense splits:** every expense has at least one `expense_splits` row (a personal expense has one row for the payer), and its rows sum to `total_amount`.
- **Totals:** `subtotal + tax_amount + tip_amount = total_amount` when `subtotal` is set.
- **Assets and liabilities:** every account type is `asset` or `liability`. Built-ins: Cash, Debit Card and Saving are assets; Credit Card and Owe are liabilities.
  - A liability's ledger balance is negative (money owed), so net worth is just `sum(amount)` over all of a user's accounts.
  - Never store flipped signs or use `abs()` in stored data. Flip the sign only for display.
  - Paying a credit card bill or repaying an Owe account is a `transfer`, never an `expense`, so spending is not counted twice.
  - An account can be archived only when its balance is 0, so archived accounts never hide debt.
- **Debts are derived** from `expense_splits` minus `settlements` (`v_pairwise_balances`). Never store a "who owes whom" total.
- **`item_splits` is the input** (who shares each item). **`expense_splits` is the output** (each person's rounded share, frozen at save). Shares are rounded by largest remainder so they sum exactly to the total.

**Writes go through RPC functions**
- Multi-row writes (`create_expense`, `create_transfer`, `settle_up`, `update_expense`) are PL/pgSQL functions, so each one runs in a single database transaction.
- Clients get `select` policies on tables but no direct `insert`/`update`/`delete` policies on the money tables.
- Because clients have no write policies on money tables, money-writing RPC functions are `security definer`. Each one must:
  - `set search_path = ''` and use schema-qualified names
  - check `(select auth.uid())` and validate every input itself (ownership, positive amounts, same currency)
  - `revoke execute ... from public, anon` and `grant execute ... to authenticated`
- Read-only helpers are `security invoker`, except the small `private.*` helpers used inside policies to avoid RLS recursion, and the invariant trigger functions, which must see rows RLS would hide.
- Generated types make RPC arguments without a SQL default required and non-null. Give optional arguments a `default`.

**Row Level Security**
- Enable RLS on every new table in the same migration that creates it, and add a pgTAP test proving another user cannot read it.
- In policies, write `(select auth.uid())`, not bare `auth.uid()`, so Postgres evaluates it once per query.
- Index every column a policy or join filters on (for example `expense_splits(user_id, transaction_id)`).
- Views exposed to clients use `with (security_invoker = true)` so RLS still applies.
- The `analytics` schema is never exposed through the API.

**Performance work**
- Before claiming a query is faster, show `explain (analyze, buffers)` output from before and after on the generated large dataset (`supabase/perf/`), and record the numbers in `design.md`.
- Policies never call a boolean function per row (`using (private.is_party(id))`): use the set helpers, `id in (select private.my_txn_ids())` / `user_id in (select private.my_people())`.

## Security

- The publishable (anon) key is the only key allowed in the app. The secret (service_role) key and the OCR.space API key live only in Edge Function secrets and the ETL environment.
- Never commit `.env` files or keys. `.env.example` lists variable names only.
- The `receipts` bucket is private. Object paths are `{user_id}/{uuid}.jpg`, the storage policy checks that the first folder equals `auth.uid()`, and the app shows images through signed URLs.

## App conventions

- TypeScript strict mode. Use the generated `Database` types for every query and RPC call.
- Keep each feature in its own folder under `src/features/<feature>` with its screens, hooks and queries.
- Call RPCs as `supabase.rpc('create_expense', {...})`; do not chain several inserts from the app.
- Show OCR results as an editable table. Highlight cells whose confidence is below the threshold in `design.md`, and block Save while items + tax + tip do not equal the total.
- Totals and shares come from SQL (`get_home_summary`, `get_month_total`, `preview_expense_shares`). Do not add money up in TypeScript.
- Expo routes live in `frontend/src/app/` (the SDK 58 layout).
- The frontend never imports backend code. It depends only on the generated `Database` types and the Edge Function's JSON response (mirrored as `ReceiptDraft` in `frontend/src/features/scan/draft.tsx`).

## Python (backend/etl/)

- Python 3.12, type hints, `ruff` for linting.
- Connect with the read-only `etl_reader` role through the connection string in `ETL_DATABASE_URL`.
- Extraction is incremental (`updated_at > watermark`, with the watermark stored in `analytics.etl_runs`).
- Data-quality checks run before every load, and a failed check fails the run. Never load partial data.

## Definition of done

1. Migration added (if the schema changed), `supabase db reset` succeeds, `supabase test db` passes.
2. New tables have RLS and a cross-user test; new RPC functions have tests for success and for rejecting bad input.
3. TypeScript types regenerated and the app compiles.
4. `design.md` updated if the schema, a flow or an invariant changed.

## Do not

- Edit applied migrations, or change the database by hand in Studio without a migration.
- Store balances or debt totals in a column.
- Use floats for money.
- Put the secret key or the OCR API key in the app.
- Run `supabase db push` or touch the remote project unless explicitly asked.
