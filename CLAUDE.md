# CLAUDE.md

Guidance for Claude Code when working in this repository. Read `design.md` for the full design; this file holds the rules to follow while coding.

## Project

A mobile spending tracker built as a data engineering portfolio project. The database is the focus. Features:

- Calendar of spending
- Receipt and item photos
- Transfers between in-app wallets (not real bank accounts)
- Receipt scanning: OCR fills an items table, the user shares each item with all, some or no friends, then picks who paid
- An owe/owed list
- Analytics built on a star schema

## Stack

| Layer | Choice |
| --- | --- |
| Mobile app | React Native + Expo (TypeScript, expo-router), `@supabase/supabase-js` |
| Database | Supabase Postgres (migrations in `supabase/migrations`) |
| Auth | Supabase Auth; `public.profiles` mirrors `auth.users` |
| Files | Supabase Storage, private bucket `receipts` |
| Server logic | Postgres functions (RPC) for writes; Supabase Edge Functions (Deno/TypeScript) for OCR |
| OCR | AWS Textract AnalyzeExpense, called from the `scan-receipt` Edge Function |
| ETL / scripts | Python 3.12 in `etl/` |
| DB tests | pgTAP in `supabase/tests`, run with `supabase test db` |

There is no separate backend server. The app reads tables through the Supabase client and writes through RPC functions.

## Repository layout

```
.
├── CLAUDE.md
├── design.md
├── app/                          # Expo app
│   ├── app/                      # expo-router screens
│   └── src/
│       ├── lib/supabase.ts       # the only place the client is created
│       ├── features/             # calendar, expenses, scan, transfer, balances, insights
│       └── types/database.ts     # GENERATED, do not edit by hand
├── supabase/
│   ├── config.toml
│   ├── migrations/               # timestamped SQL, append-only
│   ├── seed.sql                  # small, readable demo data
│   ├── functions/scan-receipt/   # Edge Function: Storage -> Textract -> ocr_raw + draft items
│   └── tests/                    # pgTAP tests, one file per area
└── etl/
    ├── generate_fake_data.py     # Faker-based volume data for performance work
    ├── pipeline/                 # extract.py, transform.py, checks.py, load.py, run.py
    └── requirements.txt
```

## Commands

```bash
# Local stack (needs Docker)
supabase start                    # Postgres, Auth, Storage, Studio
supabase db reset                 # rebuild local DB from migrations + seed.sql
supabase test db                  # run pgTAP tests
supabase db lint                  # lint SQL functions

# Schema changes
supabase migration new <snake_case_name>
supabase gen types typescript --local > app/src/types/database.ts

# Edge Functions
supabase functions serve scan-receipt
supabase secrets set AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_REGION=...

# Remote (only when asked)
supabase db push                  # apply new migrations to the linked project

# App
cd app && npx expo start

# Python
cd etl && python -m pipeline.run
python etl/generate_fake_data.py --users 10000 --months 24
```

## Database rules (most important)

**Migrations**
- Change the schema only with a new migration (`supabase migration new`). Never edit a migration that has already been applied or pushed.
- After any schema change, run `supabase db reset`, then `supabase test db`, then regenerate the TypeScript types. A change is not done until all three pass.

**Naming and types**
- Tables use plural `snake_case`. Primary keys are `<singular>_id bigint generated always as identity`, except `profiles.user_id`, which is the `auth.users` uuid.
- Every user reference is a `uuid` foreign key to `public.profiles(user_id)`.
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
- Read-only helpers are `security invoker`, except the small `private.*` helpers used inside policies to avoid RLS recursion.

**Row Level Security**
- Enable RLS on every new table in the same migration that creates it, and add a pgTAP test proving another user cannot read it.
- In policies, write `(select auth.uid())`, not bare `auth.uid()`, so Postgres evaluates it once per query.
- Index every column a policy or join filters on (for example `expense_splits(user_id, transaction_id)`).
- Views exposed to clients use `with (security_invoker = true)` so RLS still applies.
- The `analytics` schema is never exposed through the API.

**Performance work**
- Before claiming a query is faster, show `explain (analyze, buffers)` output from before and after on the generated large dataset, and record the numbers in `design.md`.

## Security

- The publishable (anon) key is the only key allowed in the app. The secret (service_role) key and AWS credentials live only in Edge Function secrets and the ETL environment.
- Never commit `.env` files or keys. `.env.example` lists variable names only.
- The `receipts` bucket is private. Object paths are `{user_id}/{uuid}.jpg`, the storage policy checks that the first folder equals `auth.uid()`, and the app shows images through signed URLs.

## App conventions

- TypeScript strict mode. Use the generated `Database` types for every query and RPC call.
- Keep each feature in its own folder under `src/features/<feature>` with its screens, hooks and queries.
- Call RPCs as `supabase.rpc('create_expense', {...})`; do not chain several inserts from the app.
- Show OCR results as an editable table. Highlight cells whose confidence is below the threshold in `design.md`, and block Save while items + tax + tip do not equal the total.

## Python (etl/)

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
- Put the secret key or AWS credentials in the app.
- Run `supabase db push` or touch the remote project unless explicitly asked.
