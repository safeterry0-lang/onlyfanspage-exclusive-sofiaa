# onlyfanspage-exclusive-sofiaa

Static Vite + React profile site deployed on Vercel, with Supabase Auth.

## Stablecoin subscription checkout

The website side of the self-hosted stablecoin checkout (Vercel Functions under
`api/`, Supabase tables in `supabase/migrations/`, tests in `tests/`) is
documented in [docs/checkout.md](docs/checkout.md). It lives on the
`feat/stablecoin-checkout` branch and is not merged or deployed yet.

## Development

```bash
npm install
npm run dev
npm run lint
npm run typecheck
npm test
npm run build
```
