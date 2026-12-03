# Backend

Everything that runs on or against Supabase. Run these commands from this folder. They need Docker Desktop running; if `docker` is not found, add `~/.docker/bin` to your PATH.

```bash
supabase start                 # local Postgres, Auth, Storage, Studio (http://127.0.0.1:54323)
supabase db reset              # rebuild from migrations + seed.sql
supabase test db               # pgTAP tests
supabase db lint               # lint SQL functions
supabase db advisors           # security and performance checks

# after any schema change: reset, test, then regenerate the frontend's types
supabase gen types typescript --local > ../frontend/src/types/database.ts
```

## Layout

| Path | Contents |
| --- | --- |
| `supabase/migrations/` | Append-only SQL: schema, invariant triggers, RLS, read views, money RPCs, social RPCs, storage |
| `supabase/tests/` | pgTAP: RLS, wallets, expenses, transfers and settlements, friends and storage, share preview, calendar |
| `supabase/seed.sql` | Demo users: Alice and Bob (password `password123`), plus Alice's guest Carol |
| `supabase/functions/scan-receipt/` | Edge Function: Storage → OCR.space → `attachments.ocr_raw` → draft receipt |

## Edge Function

```bash
cp supabase/functions/.env.example supabase/functions/.env   # add your OCR.space API key
supabase functions serve --env-file supabase/functions/.env
docker run --rm -v "$PWD/supabase/functions/scan-receipt:/app" -w /app denoland/deno test --allow-net=jsr.io parse_test.ts
```

For the hosted project (only when you choose to): `supabase secrets set OCR_SPACE_API_KEY=...`, `supabase db push`, `supabase functions deploy scan-receipt`.
