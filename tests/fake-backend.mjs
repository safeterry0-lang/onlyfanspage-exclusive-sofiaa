import { createHash } from 'node:crypto';

export const TEST_ENV = Object.freeze({
  SUPABASE_URL: 'https://project.supabase.test',
  SUPABASE_ANON_KEY: 'test-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  CHECKOUT_API_URL: 'https://checkout.worker.test',
  CHECKOUT_API_KEY: 'test-website-api-key',
  CHECKOUT_WEBHOOK_SECRET: 'test-webhook-signing-secret',
});

export function applyTestEnv(overrides = {}) {
  Object.assign(process.env, TEST_ENV, overrides);
}

function json(status, data) {
  if (data === undefined) return new Response(null, { status });
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function eqValue(url, key) {
  const raw = url.searchParams.get(key);
  if (!raw || !raw.startsWith('eq.')) return null;
  return raw.slice(3);
}

function pick(row, select) {
  if (!select || select === '*') return row;
  const out = {};
  for (const column of select.split(',').map((c) => c.trim()).filter(Boolean)) {
    if (column in row) out[column] = row[column];
  }
  return out;
}

/**
 * In-memory stand-in for the parts of Supabase Auth, PostgREST and the checkout
 * Worker that the Vercel Functions call. It mirrors the SQL behaviour of
 * `release_checkout_order` from supabase/migrations/0001_checkout.sql.
 */
export function createFakeBackend() {
  const state = {
    users: new Map(), // access token -> user
    orders: new Map(), // order id -> checkout_orders row
    events: new Map(), // event id -> checkout_webhook_events row
    entitlements: new Map(), // user id -> checkout_entitlements row
    workerOrders: new Map(), // order id -> { price, token }
    workerCalls: [],
    workerMode: 'ok', // 'ok' | 'fail' | 'evil-url'
    requests: [],
  };

  function restTable(table, method, url, body, prefer) {
    if (table === 'checkout_orders') {
      if (method === 'GET') {
        let rows = [...state.orders.values()];
        const id = eqValue(url, 'id');
        const userId = eqValue(url, 'user_id');
        if (id !== null) rows = rows.filter((row) => row.id === id);
        if (userId !== null) rows = rows.filter((row) => row.user_id === userId);
        return json(200, rows.map((row) => pick(row, url.searchParams.get('select'))));
      }
      if (method === 'POST') {
        if (state.orders.has(body.id)) return json(409, { code: '23505', message: 'duplicate key' });
        const row = { ...body };
        state.orders.set(row.id, row);
        return prefer.includes('return=representation') ? json(201, [row]) : json(201);
      }
      if (method === 'PATCH') {
        const id = eqValue(url, 'id');
        const row = state.orders.get(id);
        if (row) Object.assign(row, body);
        return json(204);
      }
    }
    if (table === 'checkout_webhook_events') {
      if (method === 'POST') {
        const row = { ...body };
        if (state.events.has(row.event_id)) {
          if (prefer.includes('resolution=ignore-duplicates')) {
            return prefer.includes('return=representation') ? json(201, []) : json(201);
          }
          return json(409, { code: '23505', message: 'duplicate key' });
        }
        state.events.set(row.event_id, row);
        return prefer.includes('return=representation') ? json(201, [row]) : json(201);
      }
      if (method === 'GET') {
        const eventId = eqValue(url, 'event_id');
        const rows = eventId === null ? [...state.events.values()] : [state.events.get(eventId)].filter(Boolean);
        return json(200, rows.map((row) => pick(row, url.searchParams.get('select'))));
      }
      if (method === 'PATCH') {
        const eventId = eqValue(url, 'event_id');
        const row = state.events.get(eventId);
        if (row) Object.assign(row, body);
        return json(204);
      }
    }
    if (table === 'checkout_entitlements') {
      if (method === 'GET') {
        const userId = eqValue(url, 'user_id');
        const row = userId === null ? null : state.entitlements.get(userId);
        return json(200, row ? [pick(row, url.searchParams.get('select'))] : []);
      }
    }
    return json(404, { message: `unhandled table ${table}` });
  }

  function releaseOrder(args) {
    const nowIso = new Date().toISOString();
    const order = state.orders.get(args.p_order_id);
    if (!order) return { ok: false, reason: 'unknown_order' };
    if (order.status === 'paid') return { ok: true, released: false, reason: 'already_paid' };
    if (order.status !== 'pending') return { ok: false, reason: 'order_not_pending', status: order.status };
    if (order.price_units !== Number(args.p_price_units)) return { ok: false, reason: 'price_mismatch' };
    const days = order.plan === 'monthly' ? 30 : order.plan === 'quarterly' ? 90 : null;
    if (days === null) return { ok: false, reason: 'unknown_plan' };

    Object.assign(order, {
      status: 'paid',
      paid_at: args.p_paid_at ?? nowIso,
      amount_units: Number(args.p_amount_units),
      amount: args.p_amount,
      network: args.p_network,
      token: args.p_token,
      tx_hash: args.p_tx_hash,
      last_error: null,
      updated_at: nowIso,
    });

    const existing = state.entitlements.get(order.user_id);
    const existingMs = existing ? Date.parse(existing.active_until) : NaN;
    const baseMs = Number.isFinite(existingMs) && existingMs > Date.now() ? existingMs : Date.now();
    const activeUntil = new Date(baseMs + days * 86_400_000).toISOString();
    state.entitlements.set(order.user_id, {
      user_id: order.user_id,
      plan: order.plan,
      active_until: activeUntil,
      last_order_id: args.p_order_id,
      updated_at: nowIso,
    });
    return { ok: true, released: true, active_until: activeUntil };
  }

  async function fetchImpl(input, init = {}) {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const parsed = new URL(url);
    state.requests.push(`${method} ${parsed.origin}${parsed.pathname}`);

    if (parsed.origin === TEST_ENV.SUPABASE_URL) {
      const apikey = headers.get('apikey');
      if (parsed.pathname === '/auth/v1/user') {
        if (apikey !== TEST_ENV.SUPABASE_ANON_KEY) return json(401, { msg: 'bad api key' });
        const auth = headers.get('authorization') ?? '';
        const token = auth.replace(/^Bearer\s+/i, '');
        const user = state.users.get(token);
        return user ? json(200, { id: user.id, email: user.email ?? null }) : json(401, { msg: 'invalid token' });
      }
      if (parsed.pathname.startsWith('/rest/v1/')) {
        if (apikey !== TEST_ENV.SUPABASE_SERVICE_ROLE_KEY) return json(401, { message: 'bad service key' });
        const prefer = headers.get('prefer') ?? '';
        const body = typeof init.body === 'string' && init.body.length > 0 ? JSON.parse(init.body) : undefined;
        const rest = parsed.pathname.slice('/rest/v1/'.length);
        if (rest === 'rpc/release_checkout_order') {
          return json(200, releaseOrder(body));
        }
        return restTable(rest, method, parsed, body, prefer);
      }
      return json(404, { message: 'unknown supabase route' });
    }

    if (parsed.origin === TEST_ENV.CHECKOUT_API_URL) {
      if (parsed.pathname === '/api/orders' && method === 'POST') {
        const authorization = headers.get('authorization');
        const body = JSON.parse(String(init.body ?? '{}'));
        state.workerCalls.push({ authorization, body });
        if (state.workerMode === 'fail') return json(503, { error: { code: 'unavailable', message: 'down' } });
        if (authorization !== `Bearer ${TEST_ENV.CHECKOUT_API_KEY}`) {
          return json(401, { error: { code: 'unauthorized', message: 'Unauthorized.' } });
        }
        const token = createHash('sha256').update(body.order_id).digest('hex').slice(0, 48);
        const existing = state.workerOrders.get(body.order_id);
        if (!existing) state.workerOrders.set(body.order_id, { price: body.price, token });
        const checkoutUrl = state.workerMode === 'evil-url'
          ? `https://attacker.example/checkout/${token}`
          : `${TEST_ENV.CHECKOUT_API_URL}/checkout/${token}`;
        return json(existing ? 200 : 201, {
          order_id: body.order_id,
          status: 'created',
          price: `${Number(body.price).toFixed(2)}`,
          checkout_url: checkoutUrl,
        });
      }
      return json(404, { message: 'unknown worker route' });
    }

    throw new Error(`unexpected fetch in test: ${url}`);
  }

  return { state, fetch: (input, init) => fetchImpl(input, init) };
}

/** Installs the fake backend as global fetch and returns a restore function. */
export function installFakeBackend() {
  const backend = createFakeBackend();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => backend.fetch(input, init);
  return {
    backend,
    restore() {
      globalThis.fetch = originalFetch;
    },
  };
}
