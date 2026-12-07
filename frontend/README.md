# Frontend

The Expo (SDK 58) app. It only talks to the backend through the Supabase API with the publishable key: it reads tables and views, and writes through RPC functions.

```bash
cp .env.example .env     # EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY (from `supabase status` in ../backend)
npm install
npx expo start           # i / a / w for iOS, Android, web
npx tsc --noEmit && npx expo lint
```

On a physical phone, use your computer's LAN IP in `EXPO_PUBLIC_SUPABASE_URL` instead of 127.0.0.1.

`src/types/database.ts` is generated from the backend (`supabase gen types typescript --local > ../frontend/src/types/database.ts`, run in `../backend`). Do not edit it by hand.

| Path | Contents |
| --- | --- |
| `src/app/` | expo-router routes (thin re-exports) |
| `src/features/` | auth, home, accounts, calendar, expenses, scan, transfer, balances |
| `src/lib/` | Supabase client, money and date helpers, `useAsync` |
| `src/ui/` | theme and shared components |
| `design/mockups.html` | the original screen mockups (open in a browser); the theme colours come from them |
