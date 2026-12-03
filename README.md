# Expense Book

A mobile spending tracker with receipt scanning and bill splitting, built as a data engineering portfolio project. See `design.md` for the design and `CLAUDE.md` for the rules.

| Folder | What it is |
| --- | --- |
| [`backend/`](backend/README.md) | Supabase: Postgres schema and RPC functions (migrations), RLS, pgTAP tests, seed data, the `scan-receipt` Edge Function (OCR.space). Later: the Python ETL. |
| [`frontend/`](frontend/README.md) | The React Native + Expo app. It talks to the backend only through the Supabase API, typed by the generated `src/types/database.ts`. |

Quick start:

```bash
cd backend && supabase start && supabase db reset      # local stack + demo data
cd ../frontend && cp .env.example .env                  # fill in the URL and publishable key from `supabase status`
npm install && npx expo start                           # sign in as alice@example.com / password123
```
