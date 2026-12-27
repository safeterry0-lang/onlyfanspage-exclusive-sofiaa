# Stablecoin subscription checkout (website side)

This directory adds the website half of the self-hosted stablecoin checkout that
lives in a separate Cloudflare Worker. The site stays a static Vite/React app on
Vercel; three Vercel Functions and three Supabase tables were added.

Nothing here was deployed or merged from this machine. It lives on the
`feat/stablecoin-checkout` branch until reviewed.

## How it fits together

```
Customer (signed in with Supabase)
  │  POST /api/checkout/order { plan }
  ▼
Vercel Function api/checkout/order.js
  │  1. verifies Supabase access token (GET /auth/v1/user)
  │  2. inserts checkout_orders row (status = pending, server-side price)
  │  3. POST {CHECKOUT_API_URL}/api/orders  (Bearer CHECKOUT_API_KEY)
  │     { order_id: <uuid>, price: "19.99" | "49.99" }
  ▼
Checkout Worker (Cloudflare) ── returns unguessable checkout URL
  │
  │  customer pays on-chain; Worker Watcher confirms it
  ▼
Worker webhook  POST https://<site>/api/webhooks/checkout
  │  1. HMAC-SHA256(secret, timestamp + "." + rawBody), constant-time compare
  │  2. reject timestamps outside ±5 minutes
  │  3. ignore repeated event IDs
  │  4. check order ID and price against the local order
  │  5. call release_checkout_order(...) — atomic mark-paid + entitlement grant
  ▼
checkout_orders.status = paid, checkout_entitlements.active_until extended
```

The customer sees subscription status on the profile page (fetched from
`/api/checkout/status` when signed in).

## Files added / changed

| Path | Purpose |
| --- | --- |
| `api/_lib/config.js` | Server-only environment settings. |
| `api/_lib/plans.js` | Plan catalog (`monthly` $19.99/30 days, `quarterly` $49.99/90 days) and `formatUnits4`. |
| `api/_lib/supabase.js` | Token check against Supabase Auth and a small PostgREST client using the service role key. |
| `api/_lib/webhook.js` | Signature verification (`timingSafeEqual`), timestamp window, payload validation. |
| `api/_lib/http.js` | JSON response helpers. |
| `api/checkout/order.js` | `POST /api/checkout/order` — create local order + Worker order, return checkout URL. |
| `api/checkout/status.js` | `GET /api/checkout/status[?order_id=]` — caller's subscription and own order status. |
| `api/webhooks/checkout.js` | `POST /api/webhooks/checkout` — signed `order.paid` receiver. |
| `supabase/migrations/0001_checkout.sql` | Tables, indexes, RLS enablement, `release_checkout_order()` function. |
| `src/lib/checkout.ts` | Typed browser helpers used by `App.tsx`. |
| `src/App.tsx` | Plan buttons call `/api/checkout/order` and redirect to the checkout page; shows active subscription date. |
| `tests/*.test.mjs` | Node test-runner suite with an in-memory Supabase + Worker fake. |
| `.env.example` | Documents the new server-only variables. |

## Environment variables (Vercel → Project Settings → Environment Variables)

Server-only — never prefix these with `VITE_`:

| Variable | Value |
| --- | --- |
| `CHECKOUT_API_URL` | Checkout Worker origin, e.g. `https://checkout.example.workers.dev` (no trailing slash). |
| `CHECKOUT_API_KEY` | Random API key shared with the Worker (`WEBSITE_API_KEY`). |
| `CHECKOUT_WEBHOOK_SECRET` | Random signing secret shared with the Worker (`WEBHOOK_SIGNING_SECRET`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key. Bypasses RLS; server-only. |

The functions reuse `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (already set
for the app); `SUPABASE_URL` / `SUPABASE_ANON_KEY` take precedence if both exist.

On the Worker side, set:

| Worker secret | Value |
| --- | --- |
| `WEBSITE_API_KEY` | Same value as `CHECKOUT_API_KEY`. |
| `WEBHOOK_SIGNING_SECRET` | Same value as `CHECKOUT_WEBHOOK_SECRET`. |
| `WEBSITE_WEBHOOK_URL` | `https://<your-site-domain>/api/webhooks/checkout` |

Generate the two shared secrets with `openssl rand -hex 32` (or
`wrangler secret put`) and put the same value in both places. Never commit them.

## Database setup

Run `supabase/migrations/0001_checkout.sql` once in the Supabase SQL editor (or
with `psql "$SUPABASE_DB_URL" -f supabase/migrations/0001_checkout.sql`). It:

- creates `checkout_orders`, `checkout_webhook_events`, `checkout_entitlements`;
- enables row level security with **no policies**, so the anon/authenticated keys
  cannot read or write these tables; only the service role key can;
- creates `release_checkout_order(...)` (SECURITY DEFINER, `search_path`
  pinned) and revokes execute from `public`, `anon` and `authenticated`, granting
  it only to `service_role`.

`release_checkout_order` does the release atomically in one transaction:

- locks the order row; returns `unknown_order` if missing;
- if already `paid`, returns `ok, released:false, reason:"already_paid"` without
  granting time again (replay-safe);
- rejects orders that are not `pending` or whose stored price differs from the
  expected price;
- marks the order `paid` with amount, network, token, tx hash and paid time;
- upserts `checkout_entitlements`, stacking the new period on top of
  `max(active_until, now())` (30 days monthly, 90 days quarterly).

## Endpoint behaviour

### `POST /api/checkout/order`

- Requires `Authorization: Bearer <Supabase access token>`; invalid → `401`.
- Body: `{ "plan": "monthly" }` or `{ "plan": "quarterly" }`. Any client-sent
  price/amount is ignored; prices come from `api/_lib/plans.js` and must stay in
  sync with `src/config.ts`.
- Creates a local order with a server-generated UUID, calls the Worker with the
  API key, validates that the returned checkout URL is on `CHECKOUT_API_URL` with
  a `/checkout/<token>` path, and returns
  `201 { order_id, checkout_url, plan, price, status }`.
- Worker failure or an unexpected URL → `502 checkout_unavailable` (generic
  message), local order marked `failed`.
- Missing config → `503 checkout_not_configured`.

### `POST /api/webhooks/checkout`

- Verified over the exact raw body before JSON parsing.
- Bad/missing signature or timestamp outside ±300 s → `401`, nothing stored.
- Non-`order.paid` event, malformed payload, or event ID header/payload mismatch
  → `400`.
- Repeated event ID that was already processed → `200 { ok: true, duplicate: true }`
  without re-release.
- Unknown order → `404`; price mismatch (units or 4-decimal string) → `409`;
  both mark the event row `failed` and return non-2xx so the Worker retries with
  its backoff and raises an alert.
- Success → `200 { ok: true, released: true }`, event marked `processed`.

### `GET /api/checkout/status[?order_id=<uuid>]`

- Requires the caller's Supabase access token.
- Returns `{ subscription: { plan, active, active_until } | null, order: {...} | null }`.
- Orders are looked up with both `id` and `user_id`, so one customer can never
  read another customer's order.

## Frontend behaviour

- Signing in is still required before subscribing. Clicking a plan while signed
  out opens the existing auth dialog.
- When signed in, clicking a plan calls `POST /api/checkout/order` and redirects
  to the returned checkout URL. If checkout is not configured or unavailable, a
  toast shows the API's safe error message.
- While a plan request is in flight both plan buttons are disabled.
- An active subscription shows "Subscription active until <date>" under the plans.
  Locked posts themselves are unchanged by this branch.

## Tests

```bash
npm test          # node --test "tests/*.test.mjs" (27 tests)
npm run lint
npm run typecheck
npm run build
```

The suite covers: unauthenticated/unknown-plan rejection, server-side pricing,
Worker failure and foreign-origin checkout URLs, status isolation between users,
valid webhook release, **bad signature**, tampered body, stale/future timestamps,
repeated events, replayed paid order under a new event ID, price mismatch,
unknown order, event-ID mismatch, invalid JSON, entitlement stacking, retry after
failure, and an end-to-end order → webhook → status flow.

The tests run the actual Vercel handler modules against an in-memory fake of
Supabase Auth/PostgREST and the Worker. They do **not** exercise a live Supabase
Postgres instance, the SQL migration, or the Vercel runtime.

## Still required before go-live (needs approval)

1. Review this branch, then apply the migration to the Supabase project.
2. Set the Vercel env vars and matching Worker secrets.
3. Test one order against the deployed Worker on testnets (end to end).
4. Add `WEBSITE_WEBHOOK_URL=https://<site>/api/webhooks/checkout` on the Worker.
5. Confirm the "active subscription" display and decide whether locked posts
   should use `checkout_entitlements` next (not changed here).
