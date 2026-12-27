import test, { afterEach, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { POST as webhookPOST } from '../api/webhooks/checkout.js';
import { signWebhookBody, verifyWebhookSignature } from '../api/_lib/webhook.js';
import { TEST_ENV, applyTestEnv, installFakeBackend } from './fake-backend.mjs';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '33333333-3333-4333-8333-333333333333';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const DAY_MS = 86_400_000;

let harness;

beforeEach(() => {
  applyTestEnv();
  harness = installFakeBackend();
});

afterEach(() => {
  harness.restore();
});

function seedOrder(overrides = {}) {
  const order = {
    id: ORDER_ID,
    user_id: USER_ID,
    plan: 'monthly',
    price_units: 199_900,
    status: 'pending',
    checkout_url: `${TEST_ENV.CHECKOUT_API_URL}/checkout/${'a'.repeat(48)}`,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
  harness.backend.state.orders.set(order.id, order);
  return order;
}

function makePayload(overrides = {}) {
  const data = overrides.data ?? {};
  return {
    id: overrides.id ?? 'order.paid:1',
    type: overrides.type ?? 'order.paid',
    created_at: 1_800_000_000_000,
    data: {
      order_id: ORDER_ID,
      price: '19.9900',
      price_units: 199_900,
      amount: '19.9942',
      amount_units: 199_942,
      network: 'ethereum',
      token: 'USDT',
      tx_hash: `0x${'ab'.repeat(32)}`,
      paid_at: 1_800_000_000_000,
      ...data,
    },
  };
}

function webhookRequest(payload, options = {}) {
  const rawBody = options.rawBody ?? JSON.stringify(payload);
  const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const timestamp = options.timestamp ?? nowSeconds;
  const secret = options.secret ?? TEST_ENV.CHECKOUT_WEBHOOK_SECRET;
  const signature = options.signature
    ?? createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
  const headers = { 'content-type': 'application/json' };
  if (options.omitSignature !== true) headers['x-webhook-signature'] = signature;
  if (options.omitTimestamp !== true) headers['x-webhook-timestamp'] = String(timestamp);
  if (options.omitEventId !== true) headers['x-webhook-event-id'] = options.eventId ?? payload.id;
  return new Request('https://site.test/api/webhooks/checkout', {
    method: 'POST',
    headers,
    body: rawBody,
  });
}

async function deliver(request) {
  const response = await webhookPOST(request);
  let body = null;
  const text = await response.text();
  if (text) body = JSON.parse(text);
  return { status: response.status, body };
}

describe('signature verification helper', () => {
  test('signWebhookBody matches an independent HMAC-SHA256 of timestamp + "." + body', () => {
    const timestamp = 1_800_000_000;
    const rawBody = '{"hello":"world"}';
    const expected = createHmac('sha256', 'secret').update(`${timestamp}.${rawBody}`).digest('hex');
    assert.equal(signWebhookBody('secret', timestamp, rawBody), expected);
  });

  test('verifyWebhookSignature rejects malformed and missing inputs', () => {
    const nowMs = 1_800_000_000_000;
    const timestamp = Math.floor(nowMs / 1000);
    const rawBody = '{"a":1}';
    const signature = signWebhookBody('secret', timestamp, rawBody);
    assert.equal(verifyWebhookSignature({ secret: '', timestampHeader: String(timestamp), signatureHeader: signature, rawBody, nowMs }).reason, 'not_configured');
    assert.equal(verifyWebhookSignature({ secret: 'secret', timestampHeader: null, signatureHeader: signature, rawBody, nowMs }).reason, 'invalid_timestamp');
    assert.equal(verifyWebhookSignature({ secret: 'secret', timestampHeader: String(timestamp), signatureHeader: 'zz', rawBody, nowMs }).reason, 'invalid_signature');
    assert.equal(verifyWebhookSignature({ secret: 'secret', timestampHeader: String(timestamp), signatureHeader: 'a'.repeat(64), rawBody, nowMs }).reason, 'invalid_signature');
    assert.deepEqual(verifyWebhookSignature({ secret: 'secret', timestampHeader: String(timestamp), signatureHeader: signature, rawBody, nowMs }), { ok: true, timestamp });
  });
});

describe('POST /api/webhooks/checkout', () => {
  test('a valid signed order.paid event releases the order and grants subscription time', async () => {
    seedOrder();
    const before = Date.now();
    const result = await deliver(webhookRequest(makePayload()));
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { ok: true, released: true });

    const order = harness.backend.state.orders.get(ORDER_ID);
    assert.equal(order.status, 'paid');
    assert.equal(order.amount_units, 199_942);
    assert.equal(order.amount, '19.9942');
    assert.equal(order.network, 'ethereum');
    assert.equal(order.token, 'USDT');
    assert.equal(order.tx_hash, `0x${'ab'.repeat(32)}`);
    assert.equal(order.paid_at, new Date(1_800_000_000_000).toISOString());

    const entitlement = harness.backend.state.entitlements.get(USER_ID);
    assert.equal(entitlement.plan, 'monthly');
    assert.equal(entitlement.last_order_id, ORDER_ID);
    const untilMs = Date.parse(entitlement.active_until);
    assert.ok(untilMs >= before + 30 * DAY_MS - 5_000, 'entitlement ends about 30 days from now');
    assert.ok(untilMs <= Date.now() + 30 * DAY_MS + 5_000, 'entitlement does not exceed 30 days');

    const event = harness.backend.state.events.get('order.paid:1');
    assert.equal(event.status, 'processed');
    assert.equal(event.attempts, 1);
    assert.ok(event.processed_at);
  });

  test('rejects a bad signature and leaves the order pending', async () => {
    seedOrder();
    const payload = makePayload();
    const wrongSecret = await deliver(webhookRequest(payload, { secret: 'not-the-shared-secret' }));
    assert.equal(wrongSecret.status, 401);
    assert.equal(wrongSecret.body.error.code, 'invalid_signature');

    const malformed = await deliver(webhookRequest(payload, { signature: 'not-hex' }));
    assert.equal(malformed.status, 401);

    const missingSignature = await deliver(webhookRequest(payload, { omitSignature: true }));
    assert.equal(missingSignature.status, 401);

    assert.equal(harness.backend.state.orders.get(ORDER_ID).status, 'pending');
    assert.equal(harness.backend.state.events.size, 0);
    assert.equal(harness.backend.state.entitlements.size, 0);
  });

  test('rejects a body that was modified after signing', async () => {
    seedOrder();
    const signedPayload = makePayload();
    const signedBody = JSON.stringify(signedPayload);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', TEST_ENV.CHECKOUT_WEBHOOK_SECRET)
      .update(`${nowSeconds}.${signedBody}`, 'utf8')
      .digest('hex');

    const tampered = makePayload({ data: { amount_units: 1, tx_hash: `0x${'cd'.repeat(32)}` } });
    const request = new Request('https://site.test/api/webhooks/checkout', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-webhook-timestamp': String(nowSeconds),
        'x-webhook-signature': signature,
        'x-webhook-event-id': tampered.id,
      },
      body: JSON.stringify(tampered),
    });
    const result = await deliver(request);
    assert.equal(result.status, 401);
    assert.equal(harness.backend.state.orders.get(ORDER_ID).status, 'pending');
    assert.equal(harness.backend.state.events.size, 0);
  });

  test('rejects old timestamps and far-future timestamps even with a valid signature', async () => {
    seedOrder();
    const nowMs = Date.now();
    const stale = await deliver(webhookRequest(makePayload(), { timestamp: Math.floor(nowMs / 1000) - 301 }));
    assert.equal(stale.status, 401);
    assert.equal(stale.body.error.code, 'stale_timestamp');

    const future = await deliver(webhookRequest(makePayload(), { timestamp: Math.floor(nowMs / 1000) + 301 }));
    assert.equal(future.status, 401);
    assert.equal(future.body.error.code, 'stale_timestamp');

    assert.equal(harness.backend.state.orders.get(ORDER_ID).status, 'pending');
    assert.equal(harness.backend.state.entitlements.size, 0);

    // Just inside the window is accepted.
    const fresh = await deliver(webhookRequest(makePayload(), { timestamp: Math.floor(nowMs / 1000) - 120 }));
    assert.equal(fresh.status, 200);
  });

  test('ignores repeated deliveries of the same event ID', async () => {
    seedOrder();
    const payload = makePayload();
    const first = await deliver(webhookRequest(payload));
    assert.equal(first.status, 200);
    assert.deepEqual(first.body, { ok: true, released: true });
    const untilAfterFirst = harness.backend.state.entitlements.get(USER_ID).active_until;

    const second = await deliver(webhookRequest(payload));
    assert.equal(second.status, 200);
    assert.deepEqual(second.body, { ok: true, duplicate: true });
    const third = await deliver(webhookRequest(payload));
    assert.equal(third.status, 200);
    assert.deepEqual(third.body, { ok: true, duplicate: true });

    assert.equal(harness.backend.state.entitlements.get(USER_ID).active_until, untilAfterFirst);
    assert.equal(harness.backend.state.events.size, 1);
    assert.equal(harness.backend.state.events.get('order.paid:1').attempts, 1);
  });

  test('does not extend the subscription twice when an already paid order is signalled under a new event ID', async () => {
    seedOrder();
    const first = await deliver(webhookRequest(makePayload({ id: 'order.paid:1' })));
    assert.equal(first.status, 200);
    const untilAfterFirst = harness.backend.state.entitlements.get(USER_ID).active_until;

    const replay = await deliver(webhookRequest(makePayload({ id: 'order.paid:2' })));
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, { ok: true, duplicate: true });
    assert.equal(harness.backend.state.entitlements.get(USER_ID).active_until, untilAfterFirst);
  });

  test('routes a price mismatch to a failed event and does not release the order', async () => {
    seedOrder();
    const wrongUnits = makePayload({ data: { price: '0.0100', price_units: 100 } });
    const unitsResult = await deliver(webhookRequest(wrongUnits));
    assert.equal(unitsResult.status, 409);
    assert.equal(unitsResult.body.error.code, 'price_mismatch');
    assert.equal(harness.backend.state.orders.get(ORDER_ID).status, 'pending');
    assert.equal(harness.backend.state.entitlements.size, 0);
    assert.equal(harness.backend.state.events.get('order.paid:1').status, 'failed');
    assert.equal(harness.backend.state.events.get('order.paid:1').last_error, 'price_mismatch');

    // Matching units with a non-canonical price string is also rejected.
    const wrongString = makePayload({ id: 'order.paid:3', data: { price: '19.99', price_units: 199_900 } });
    const stringResult = await deliver(webhookRequest(wrongString));
    assert.equal(stringResult.status, 409);
    assert.equal(stringResult.body.error.code, 'price_mismatch');
    assert.equal(harness.backend.state.orders.get(ORDER_ID).status, 'pending');
  });

  test('rejects unknown orders without creating an entitlement', async () => {
    const result = await deliver(webhookRequest(makePayload({ data: { order_id: '99999999-9999-4999-8999-999999999999' } })));
    assert.equal(result.status, 404);
    assert.equal(result.body.error.code, 'unknown_order');
    assert.equal(harness.backend.state.events.get('order.paid:1').status, 'failed');
    assert.equal(harness.backend.state.events.get('order.paid:1').last_error, 'unknown_order');
    assert.equal(harness.backend.state.entitlements.size, 0);
  });

  test('rejects a mismatched event ID header and malformed payloads', async () => {
    seedOrder();
    const payload = makePayload();
    const mismatch = await deliver(webhookRequest(payload, { eventId: 'order.paid:other' }));
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.body.error.code, 'event_id_mismatch');

    const wrongType = await deliver(webhookRequest(makePayload({ id: 'x', type: 'order.refunded' })));
    assert.equal(wrongType.status, 400);
    assert.equal(wrongType.body.error.code, 'unsupported_event');

    const rawBadJson = '{"id":';
    const nowSeconds = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', TEST_ENV.CHECKOUT_WEBHOOK_SECRET)
      .update(`${nowSeconds}.${rawBadJson}`, 'utf8')
      .digest('hex');
    const badJson = await deliver(new Request('https://site.test/api/webhooks/checkout', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-webhook-timestamp': String(nowSeconds),
        'x-webhook-signature': signature,
        'x-webhook-event-id': 'order.paid:1',
      },
      body: rawBadJson,
    }));
    assert.equal(badJson.status, 400);
    assert.equal(badJson.body.error.code, 'invalid_json');

    assert.equal(harness.backend.state.orders.get(ORDER_ID).status, 'pending');
    assert.equal(harness.backend.state.entitlements.size, 0);
  });

  test('stacks subscription time when the same customer pays for a second order', async () => {
    seedOrder();
    const secondOrderId = '44444444-4444-4444-8444-444444444444';
    seedOrder({ id: secondOrderId, plan: 'quarterly', price_units: 499_900 });

    const first = await deliver(webhookRequest(makePayload()));
    assert.equal(first.status, 200);
    const firstUntilMs = Date.parse(harness.backend.state.entitlements.get(USER_ID).active_until);

    const second = await deliver(webhookRequest(makePayload({
      id: 'order.paid:7',
      data: {
        order_id: secondOrderId,
        price: '49.9900',
        price_units: 499_900,
        amount: '49.9931',
        amount_units: 499_931,
      },
    })));
    assert.equal(second.status, 200);
    assert.deepEqual(second.body, { ok: true, released: true });
    const entitlement = harness.backend.state.entitlements.get(USER_ID);
    assert.equal(entitlement.plan, 'quarterly');
    assert.ok(entitlement.last_order_id === secondOrderId);
    assert.ok(Date.parse(entitlement.active_until) >= firstUntilMs + 90 * DAY_MS - 1_000);
  });

  test('a second failed attempt can still be retried and processed', async () => {
    seedOrder();
    // First attempt fails validation inside the Worker's own order table? Simulate a storage
    // failure after the event row was recorded, then a successful retry of the same event.
    const order = harness.backend.state.orders.get(ORDER_ID);
    order.price_units = 100; // force a mismatch on the first attempt
    const first = await deliver(webhookRequest(makePayload()));
    assert.equal(first.status, 409);
    assert.equal(harness.backend.state.events.get('order.paid:1').status, 'failed');

    order.price_units = 199_900;
    const retry = await deliver(webhookRequest(makePayload()));
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.body, { ok: true, released: true });
    const event = harness.backend.state.events.get('order.paid:1');
    assert.equal(event.status, 'processed');
    assert.equal(event.attempts, 2);
    assert.equal(harness.backend.state.entitlements.get(USER_ID).last_order_id, ORDER_ID);
  });

  test('responds 503 when the webhook secret is not configured', async () => {
    seedOrder();
    delete process.env.CHECKOUT_WEBHOOK_SECRET;
    const result = await deliver(webhookRequest(makePayload()));
    assert.equal(result.status, 503);
    assert.equal(result.body.error.code, 'webhook_not_configured');
    assert.equal(harness.backend.state.orders.get(ORDER_ID).status, 'pending');
  });

  test('does not apply an event meant for another owner to the wrong entitlement', async () => {
    seedOrder({ user_id: OTHER_USER_ID });
    const result = await deliver(webhookRequest(makePayload()));
    assert.equal(result.status, 200);
    assert.equal(harness.backend.state.entitlements.has(USER_ID), false);
    assert.equal(harness.backend.state.entitlements.get(OTHER_USER_ID).last_order_id, ORDER_ID);
  });
});
