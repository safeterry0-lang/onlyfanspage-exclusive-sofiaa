import test, { afterEach, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { POST as createOrderPOST } from '../api/checkout/order.js';
import { GET as statusGET } from '../api/checkout/status.js';
import { POST as webhookPOST } from '../api/webhooks/checkout.js';
import { TEST_ENV, applyTestEnv, installFakeBackend } from './fake-backend.mjs';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '33333333-3333-4333-8333-333333333333';
const USER_TOKEN = 'valid-user-access-token';

let harness;

beforeEach(() => {
  applyTestEnv();
  harness = installFakeBackend();
  harness.backend.state.users.set(USER_TOKEN, { id: USER_ID, email: 'fan@example.test' });
});

afterEach(() => {
  harness.restore();
});

function orderRequest(body, options = {}) {
  const headers = { 'content-type': 'application/json' };
  if (options.token !== null) headers.authorization = `Bearer ${options.token ?? USER_TOKEN}`;
  return new Request('https://site.test/api/checkout/order', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function statusRequest(query = '', token = USER_TOKEN) {
  return new Request(`https://site.test/api/checkout/status${query}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

async function call(handler, request) {
  const response = await handler(request);
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function createOrder(body, options) {
  return call(createOrderPOST, orderRequest(body, options));
}

describe('POST /api/checkout/order', () => {
  test('requires a signed-in Supabase user', async () => {
    const missing = await createOrder({ plan: 'monthly' }, { token: null });
    assert.equal(missing.status, 401);
    const invalid = await createOrder({ plan: 'monthly' }, { token: 'not-a-real-token' });
    assert.equal(invalid.status, 401);
    assert.equal(harness.backend.state.orders.size, 0);
    assert.equal(harness.backend.state.workerCalls.length, 0);
  });

  test('rejects unknown plans and malformed bodies', async () => {
    for (const body of [{}, { plan: 'yearly' }, { plan: 'toString' }, { plan: 5 }, [], 'monthly', null]) {
      const result = await createOrder(body);
      assert.equal(result.status, 400, `expected 400 for ${JSON.stringify(body)}`);
    }
    const badJson = await createOrder('{not json');
    assert.equal(badJson.status, 400);
    assert.equal(harness.backend.state.orders.size, 0);
    assert.equal(harness.backend.state.workerCalls.length, 0);
  });

  test('creates a local order and asks the Worker to create the matching order', async () => {
    const result = await createOrder({ plan: 'monthly' });
    assert.equal(result.status, 201);
    assert.match(result.body.order_id, /^[0-9a-f-]{36}$/);
    assert.equal(result.body.plan, 'monthly');
    assert.equal(result.body.price, '19.99');
    assert.equal(result.body.status, 'pending');
    assert.match(
      result.body.checkout_url,
      new RegExp(`^${TEST_ENV.CHECKOUT_API_URL.replace(/[.]/g, '\\.')}/checkout/[a-f0-9]{48}$`),
    );

    assert.equal(harness.backend.state.workerCalls.length, 1);
    const workerCall = harness.backend.state.workerCalls[0];
    assert.equal(workerCall.authorization, `Bearer ${TEST_ENV.CHECKOUT_API_KEY}`);
    assert.deepEqual(workerCall.body, { order_id: result.body.order_id, price: '19.99' });

    const stored = harness.backend.state.orders.get(result.body.order_id);
    assert.equal(stored.user_id, USER_ID);
    assert.equal(stored.plan, 'monthly');
    assert.equal(stored.price_units, 199_900);
    assert.equal(stored.status, 'pending');
    assert.equal(stored.checkout_url, result.body.checkout_url);
  });

  test('uses the server-side plan price and ignores any price sent by the client', async () => {
    const result = await createOrder({ plan: 'quarterly', price: '0.0001', price_units: 1, amount: '1.0000' });
    assert.equal(result.status, 201);
    assert.equal(result.body.price, '49.99');
    assert.deepEqual(harness.backend.state.workerCalls[0].body, { order_id: result.body.order_id, price: '49.99' });
    const stored = harness.backend.state.orders.get(result.body.order_id);
    assert.equal(stored.price_units, 499_900);
    assert.equal(stored.plan, 'quarterly');
  });

  test('returns a generic error and marks the order failed when the Worker is unavailable', async () => {
    harness.backend.state.workerMode = 'fail';
    const result = await createOrder({ plan: 'monthly' });
    assert.equal(result.status, 502);
    assert.equal(result.body.error.code, 'checkout_unavailable');
    assert.equal(result.body.error.message, 'Checkout is temporarily unavailable. Please try again shortly.');
    const stored = [...harness.backend.state.orders.values()][0];
    assert.equal(stored.status, 'failed');
    assert.equal(stored.last_error, 'worker_status_503');
  });

  test('rejects a checkout URL on an unexpected origin', async () => {
    harness.backend.state.workerMode = 'evil-url';
    const result = await createOrder({ plan: 'monthly' });
    assert.equal(result.status, 502);
    assert.equal(result.body.error.code, 'checkout_unavailable');
    const stored = [...harness.backend.state.orders.values()][0];
    assert.equal(stored.status, 'failed');
    assert.equal(stored.last_error, 'unexpected_checkout_url');
  });

  test('reports checkout as not configured when server env vars are missing', async () => {
    delete process.env.CHECKOUT_API_KEY;
    const result = await createOrder({ plan: 'monthly' });
    assert.equal(result.status, 503);
    assert.equal(result.body.error.code, 'checkout_not_configured');
    assert.equal(harness.backend.state.orders.size, 0);
  });
});

describe('GET /api/checkout/status', () => {
  test('requires a signed-in user and configured storage', async () => {
    const missing = await call(statusGET, statusRequest('', null));
    assert.equal(missing.status, 401);
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const unconfigured = await call(statusGET, statusRequest());
    assert.equal(unconfigured.status, 503);
  });

  test('returns no subscription before any payment', async () => {
    const result = await call(statusGET, statusRequest());
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { subscription: null, order: null });
  });

  test('returns the caller subscription and only the caller own order', async () => {
    const until = new Date(Date.now() + 10 * 86_400_000).toISOString();
    harness.backend.state.entitlements.set(USER_ID, {
      user_id: USER_ID,
      plan: 'monthly',
      active_until: until,
      last_order_id: 'own-order',
      updated_at: new Date().toISOString(),
    });
    harness.backend.state.orders.set('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      user_id: USER_ID,
      plan: 'monthly',
      price_units: 199_900,
      status: 'pending',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    });
    harness.backend.state.orders.set('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      user_id: OTHER_USER_ID,
      plan: 'monthly',
      price_units: 199_900,
      status: 'paid',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    });

    const result = await call(statusGET, statusRequest('?order_id=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.subscription, { plan: 'monthly', active: true, active_until: until });
    assert.equal(result.body.order.order_id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    assert.equal(result.body.order.status, 'pending');
    assert.equal(result.body.order.price, '19.9900');

    const foreign = await call(statusGET, statusRequest('?order_id=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'));
    assert.equal(foreign.status, 200);
    assert.equal(foreign.body.order, null);

    const malformed = await call(statusGET, statusRequest('?order_id=not-a-uuid'));
    assert.equal(malformed.status, 200);
    assert.equal(malformed.body.order, null);

    harness.backend.state.entitlements.get(USER_ID).active_until = new Date(Date.now() - 86_400_000).toISOString();
    const expired = await call(statusGET, statusRequest());
    assert.equal(expired.body.subscription.active, false);
  });

  test('an expired local subscription does not block a new checkout', async () => {
    harness.backend.state.entitlements.set(USER_ID, {
      user_id: USER_ID,
      plan: 'monthly',
      active_until: new Date(Date.now() - 86_400_000).toISOString(),
      last_order_id: 'old-order',
      updated_at: new Date().toISOString(),
    });
    const result = await createOrder({ plan: 'monthly' });
    assert.equal(result.status, 201);
  });
});

describe('end-to-end: order -> Worker webhook -> released order', () => {
  test('a signed order.paid webhook releases the created order and activates the subscription', async () => {
    const created = await createOrder({ plan: 'monthly' });
    assert.equal(created.status, 201);
    const orderId = created.body.order_id;

    const pending = await call(statusGET, statusRequest(`?order_id=${orderId}`));
    assert.equal(pending.body.order.status, 'pending');
    assert.equal(pending.body.subscription, null);

    const payload = {
      id: 'order.paid:42',
      type: 'order.paid',
      created_at: Date.now(),
      data: {
        order_id: orderId,
        price: '19.9900',
        price_units: 199_900,
        amount: '19.9934',
        amount_units: 199_934,
        network: 'tron',
        token: 'USDT',
        tx_hash: 'cd'.repeat(32),
        paid_at: Date.now(),
      },
    };
    const rawBody = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', TEST_ENV.CHECKOUT_WEBHOOK_SECRET)
      .update(`${timestamp}.${rawBody}`, 'utf8')
      .digest('hex');
    const webhook = await call(
      webhookPOST,
      new Request('https://site.test/api/webhooks/checkout', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-webhook-timestamp': String(timestamp),
          'x-webhook-signature': signature,
          'x-webhook-event-id': payload.id,
        },
        body: rawBody,
      }),
    );
    assert.equal(webhook.status, 200);
    assert.deepEqual(webhook.body, { ok: true, released: true });

    const released = await call(statusGET, statusRequest(`?order_id=${orderId}`));
    assert.equal(released.body.order.status, 'paid');
    assert.equal(released.body.order.price, '19.9900');
    assert.equal(released.body.subscription.plan, 'monthly');
    assert.equal(released.body.subscription.active, true);

    const stored = harness.backend.state.orders.get(orderId);
    assert.equal(stored.status, 'paid');
    assert.equal(stored.network, 'tron');
    assert.equal(stored.token, 'USDT');
    assert.equal(stored.tx_hash, 'cd'.repeat(32));
  });
});
