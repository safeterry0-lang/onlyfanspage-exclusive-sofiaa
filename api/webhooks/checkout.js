import { getCheckoutConfig } from '../_lib/config.js';
import { errorResponse, jsonResponse } from '../_lib/http.js';
import { formatUnits4 } from '../_lib/plans.js';
import { supabaseRest, supabaseRpc } from '../_lib/supabase.js';
import {
  MAX_WEBHOOK_BODY_BYTES,
  parseOrderPaidEvent,
  verifyWebhookSignature,
} from '../_lib/webhook.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

const EVENTS_TABLE = 'checkout_webhook_events';
const ORDERS_TABLE = 'checkout_orders';

async function markEvent(eventId, patch) {
  try {
    await supabaseRest(EVENTS_TABLE, {
      method: 'PATCH',
      query: { event_id: `eq.${eventId}` },
      body: patch,
      prefer: 'return=minimal',
    });
  } catch {
    // Best effort: the Worker retries and release is idempotent.
  }
}

async function failEvent(eventId, attempt, reason, status, code, message) {
  await markEvent(eventId, { status: 'failed', attempts: attempt, last_error: reason });
  return errorResponse(status, code, message);
}

/**
 * POST /api/webhooks/checkout
 *
 * Receives `order.paid` events from the checkout Worker:
 * 1. Verify the HMAC-SHA256 signature over `timestamp + "." + rawBody` in constant time.
 * 2. Reject timestamps outside a 5 minute window.
 * 3. Ignore repeated event IDs.
 * 4. Check the order ID and price against the local order.
 * 5. Release the order (mark paid + grant subscription time) via an atomic RPC.
 */
export async function POST(request) {
  const { webhookSecret } = getCheckoutConfig();
  if (!webhookSecret) {
    return errorResponse(503, 'webhook_not_configured', 'Webhook is not configured.');
  }

  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return errorResponse(400, 'invalid_body', 'Could not read request body.');
  }
  if (rawBody.length > MAX_WEBHOOK_BODY_BYTES) {
    return errorResponse(413, 'payload_too_large', 'Payload too large.');
  }

  const verification = verifyWebhookSignature({
    secret: webhookSecret,
    timestampHeader: request.headers.get('x-webhook-timestamp'),
    signatureHeader: request.headers.get('x-webhook-signature'),
    rawBody,
  });
  if (!verification.ok) {
    if (verification.reason === 'not_configured') {
      return errorResponse(503, 'webhook_not_configured', 'Webhook is not configured.');
    }
    return errorResponse(401, verification.reason, 'Invalid webhook signature or timestamp.');
  }

  const parsed = parseOrderPaidEvent(rawBody, request.headers.get('x-webhook-event-id') ?? '');
  if (!parsed.ok) {
    return errorResponse(400, parsed.reason, 'Invalid webhook payload.');
  }
  const event = parsed.event;

  // Record the event id first so repeats are ignored, without dropping the first
  // attempt if processing later fails (the Worker retries failed deliveries).
  let attempt;
  try {
    const inserted = await supabaseRest(EVENTS_TABLE, {
      method: 'POST',
      query: { on_conflict: 'event_id' },
      body: {
        event_id: event.id,
        event_type: event.type,
        status: 'received',
        attempts: 1,
        received_at: new Date().toISOString(),
      },
      prefer: 'resolution=ignore-duplicates,return=representation',
    });
    if (!inserted.ok) throw new Error(`event_insert_${inserted.status}`);
    if (Array.isArray(inserted.data) && inserted.data.length > 0) {
      attempt = 1;
    } else {
      const existing = await supabaseRest(EVENTS_TABLE, {
        method: 'GET',
        query: { event_id: `eq.${event.id}`, select: '*' },
      });
      if (!existing.ok) throw new Error(`event_read_${existing.status}`);
      const row = Array.isArray(existing.data) ? existing.data[0] : null;
      if (!row) throw new Error('event_read_empty');
      if (row.status === 'processed') {
        return jsonResponse(200, { ok: true, duplicate: true });
      }
      attempt = (Number.isSafeInteger(row.attempts) ? row.attempts : 1) + 1;
    }
  } catch {
    return errorResponse(500, 'storage_error', 'Could not record webhook event.');
  }

  let order;
  try {
    const result = await supabaseRest(ORDERS_TABLE, {
      method: 'GET',
      query: { id: `eq.${event.data.order_id}`, select: '*' },
    });
    if (!result.ok) throw new Error(`order_read_${result.status}`);
    order = Array.isArray(result.data) ? result.data[0] : null;
  } catch {
    return failEvent(event.id, attempt, 'storage_error', 500, 'storage_error', 'Could not load order.');
  }
  if (!order) {
    return failEvent(event.id, attempt, 'unknown_order', 404, 'unknown_order', 'Unknown order.');
  }
  if (order.status === 'paid') {
    await markEvent(event.id, {
      status: 'processed',
      attempts: attempt,
      processed_at: new Date().toISOString(),
      last_error: null,
    });
    return jsonResponse(200, { ok: true, duplicate: true });
  }
  if (order.status !== 'pending') {
    return failEvent(event.id, attempt, 'order_not_pending', 409, 'order_not_pending', 'Order is not awaiting payment.');
  }

  // Check the order ID (matched above) and price against what was stored when
  // the order was created. The event payload is never trusted on its own.
  const expectedPrice = typeof order.price_units === 'number' ? formatUnits4(order.price_units) : '';
  if (event.data.price_units !== order.price_units || event.data.price !== expectedPrice) {
    return failEvent(event.id, attempt, 'price_mismatch', 409, 'price_mismatch', 'Price does not match the order.');
  }

  let release;
  try {
    const result = await supabaseRpc('release_checkout_order', {
      p_order_id: order.id,
      p_price_units: order.price_units,
      p_amount_units: event.data.amount_units,
      p_amount: event.data.amount,
      p_network: event.data.network,
      p_token: event.data.token,
      p_tx_hash: event.data.tx_hash,
      p_paid_at: event.paidAt,
    });
    if (!result.ok) throw new Error(`release_${result.status}`);
    release = result.data;
  } catch {
    return failEvent(event.id, attempt, 'storage_error', 500, 'storage_error', 'Could not release order.');
  }
  if (!release || typeof release !== 'object') {
    return failEvent(event.id, attempt, 'release_failed', 500, 'storage_error', 'Could not release order.');
  }
  if (release.ok === true) {
    await markEvent(event.id, {
      status: 'processed',
      attempts: attempt,
      processed_at: new Date().toISOString(),
      last_error: null,
    });
    return jsonResponse(200, { ok: true, released: release.released === true });
  }

  const reason = typeof release.reason === 'string' ? release.reason : 'release_rejected';
  if (reason === 'unknown_order') {
    return failEvent(event.id, attempt, reason, 404, 'unknown_order', 'Unknown order.');
  }
  if (reason === 'price_mismatch') {
    return failEvent(event.id, attempt, reason, 409, 'price_mismatch', 'Price does not match the order.');
  }
  return failEvent(event.id, attempt, reason, 409, 'release_rejected', 'Order could not be released.');
}
