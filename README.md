# Expense Book

A mobile spending tracker with receipt scanning and bill splitting, built as a **data engineering portfolio project**. The app is the reason the data exists; the database is the showpiece: a normalized Supabase Postgres schema with Row Level Security on every table, double-entry ledger invariants enforced by triggers, atomic money functions, and pgTAP tests for all of it.

- [`design.md`](design.md): the full design (data model, invariants, security, RPC functions, queries, performance notes)
- [`CLAUDE.md`](CLAUDE.md): the rules the code follows

## What it does

| Feature | What the user sees | What the database does |
| --- | --- | --- |
| Sign up and setup | Email + 6-digit code, then a first-run screen to enter each account and its current balance | `create_wallets` opens every account in one transaction against a system External account |
| Accounts | Asset and liability accounts (Cash, Debit Card, Saving, Credit Card, Owe, plus custom types), balances, default wallet | Balances are always `sum(ledger_entries.amount)`; there is no balance column |
| Home dashboard | Net worth, month spent / earned / net, per-day average, change vs last month, biggest expense, top place, spending by category pie chart | `get_home_summary` and the dashboard queries do all the math in SQL |
| Calendar | Month grid with daily spending (red), income (green) and transfers; a day sheet to log Expense, Income or Transfer; searchable month list | Calendar totals and `v_my_transactions` |
| Scan a receipt | Photo → OCR fills an editable items table (low-confidence cells highlighted) → share items with friends → pick who paid → overview → save | `scan-receipt` Edge Function calls OCR.space and keeps the raw JSON in `attachments.ocr_raw`; `create_expense` writes everything atomically |
| Split bills | Each item: just me, or split equally / by quantity / by amount; tax and tip spread in proportion | `preview_expense_shares` and `create_expense` share the same SQL; shares rounded by largest remainder so they sum exactly |
| Income and transfers | Log income by category; move money between accounts (paying a card bill is a transfer, never spending) | `create_income`, `create_transfer` |
| Owe / owed | Net balance per friend, person detail, settle up | Debts are derived from `expense_splits` minus `settlements` (`v_pairwise_balances`), never stored |
| Budgets | Monthly budget overall and per category, with progress bars | `set_budget`, `get_budget_progress` |
| Friends, places, categories | Friends are guest profiles (just a name); places and categories are per user | `add_guest`, `v_my_places`, per-user `categories` |

Not built yet: the analytics star schema, the ETL pipeline and the Insights tab (see `design.md` section 10).

## Architecture

```mermaid
flowchart LR
  App["Expo app<br/>(iOS, Android, web)"]
  subgraph Supabase
    Auth["Auth"]
    API["PostgREST<br/>tables (read) + RPC (write)"]
    DB[("Postgres<br/>3NF, RLS on every table")]
    Store["Storage<br/>private bucket: receipts"]
    Fn["Edge Function<br/>scan-receipt"]
  end
  OCR["OCR.space"]

  App --> Auth
  App --> API --> DB
  App -- "upload photo" --> Store
  App -- "invoke" --> Fn
  Fn --> Store
  Fn --> OCR
  Fn -- "ocr_raw + draft" --> DB
```

There is no separate API server. The app reads tables and `security_invoker` views through the Supabase client, and every money write goes through a PL/pgSQL RPC function, so each write is one database transaction. The only contract between the two halves is the generated `frontend/src/types/database.ts`.

| Layer | Choice |
| --- | --- |
| Mobile app | React Native + Expo SDK 58 (TypeScript, expo-router), `@supabase/supabase-js` |
| Database | Supabase Postgres 17, append-only SQL migrations |
| Auth / Files | Supabase Auth; Supabase Storage (private `receipts` bucket, signed URLs) |
| Server logic | Postgres RPC functions; a Deno Edge Function for OCR |
| Tests | pgTAP (19 test files) and Deno tests for the receipt parser |
| Web deploy | Vercel (`frontend/vercel.json`, static `expo export -p web`) |

## Database highlights

- **Double-entry ledger.** The `ledger_entries` of each transaction sum to 0, checked by a deferred constraint trigger. Liabilities carry negative balances, so net worth is simply `sum(amount)` across all accounts.
- **Invariants in the database, not the app.** Deferred triggers check that expense splits sum to the total, items sum to the subtotal and settlements match their transactions; a check constraint keeps `subtotal + tax + tip = total`. Money is always `numeric(12,2)`.
- **Inputs vs outputs.** `item_splits` records who shares each item; `expense_splits` is each person's rounded share, frozen at save.
- **Security.** RLS on every table with `(select auth.uid())`, set-based policy helpers (`private.my_txn_ids()`, `private.my_people()`), `security definer` money functions with `search_path = ''` and full input validation, and execute revoked from `anon`.
- **Performance.** On a generated dataset of ~400k transactions and ~800k ledger entries, removing N+1 patterns inside RLS policies and views made every list and total 100x to 8,000x faster (for example, the friends list went from 177.7 s to 21 ms). Before/after `explain (analyze, buffers)` numbers are in `design.md` section 10.4; the scripts are in `backend/supabase/perf/`.

## Repository layout

```
.
├── design.md                      # full design
├── CLAUDE.md                      # coding rules
├── frontend/                      # Expo app (see frontend/README.md)
│   └── src/
│       ├── app/                   # expo-router routes (thin re-exports)
│       ├── features/              # auth, home, accounts, calendar, expenses, income,
│       │                          # scan, transfer, balances, places
│       ├── lib/                   # Supabase client, money and date helpers
│       ├── ui/                    # theme and shared components
│       └── types/database.ts      # generated from the database, do not edit
└── backend/                       # Supabase project (see backend/README.md)
    └── supabase/
        ├── migrations/            # append-only SQL
        ├── tests/                 # pgTAP
        ├── functions/scan-receipt/  # OCR Edge Function + parser tests
        ├── perf/                  # volume data and benchmarks
        ├── templates/             # auth email templates (6-digit code)
        └── seed.sql               # demo users
```

## Quick start

Needs Docker Desktop, the Supabase CLI and Node.js.

```bash
# 1. Backend: local Postgres, Auth, Storage and Studio, with demo data
cd backend
supabase start
supabase db reset
supabase test db                 # optional: run the pgTAP suite

# 2. Receipt scanning (optional): add an OCR.space API key
cp supabase/functions/.env.example supabase/functions/.env
supabase functions serve --env-file supabase/functions/.env

# 3. App
cd ../frontend
cp .env.example .env             # URL and publishable key from `supabase status`
npm install
npx expo start                   # i / a / w for iOS, Android, web
```

Sign in as `alice@example.com` or `bob@example.com` with password `password123`. On a physical phone, use your computer's LAN IP in `EXPO_PUBLIC_SUPABASE_URL` instead of `127.0.0.1`.

After any schema change: `supabase db reset`, `supabase test db`, then regenerate the app's types with `supabase gen types typescript --local > ../frontend/src/types/database.ts`.

## Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 1. Database | Schema, invariants, RLS, money functions, pgTAP tests | Done |
| 2. Core app | Auth, accounts, expenses, calendar, transfers, income, budgets | Done |
| 3. Receipt scanning | Photo upload, OCR Edge Function, editable items table | Done |
| 4. Sharing | Friends, item splits, who paid, owe/owed, settle up | Done |
| 5. Analytics | Fake-data generator, `analytics` star schema refreshed by `pg_cron`, Insights tab and dashboard, then an AWS pipeline (Lambda, S3 Parquet, Athena) | Next |
