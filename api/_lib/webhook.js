import { createHmac, timingSafeEqual } from 'node:crypto';

// Reject signed payloads whose timestamp is more than 5 minutes away from now.
export const WEBHOOK_TOLERANCE_SECONDS = 300;
export const MAX_WEBHOOK_BODY_BYTES = 16 * 1024;

const TIMESTAMP = /^\d{1,12}$/;
const HEX_SIGNATURE = /^[0-9a-f]{64}$/i;
const ORDER_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Computes the hex HMAC-SHA256 of `timestamp + "." + rawBody`, matching the Worker. */
export function signWebhookBody(secret, timestampSeconds, rawBody) {
  return createHmac('sha256', secret).update(`${timestampSeconds}.${rawBody}`, 'utf8').digest('hex');
}

/**
 * Verifies the Worker's webhook signature over the exact raw body.
 * - Rejects missing/malformed headers, stale or far-future timestamps.
 * - Compares the expected and provided MAC in constant time with timingSafeEqual.
 * - Never throws; returns { ok: true } or { ok: false, reason }.
 */
export function verifyWebhookSignature({
  secret,
  timestampHeader,
  signatureHeader,
  rawBody,
  nowMs = Date.now(),
  toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS,
}) {
  if (typeof secret !== 'string' || secret.length === 0) return { ok: false, reason: 'not_configured' };
  if (typeof rawBody !== 'string') return { ok: false, reason: 'invalid_body' };
  const timestampText = typeof timestampHeader === 'string' ? timestampHeader.trim() : '';
  if (!TIMESTAMP.test(timestampText)) return { ok: false, reason: 'invalid_timestamp' };
  const signatureText = typeof signatureHeader === 'string' ? signatureHeader.trim() : '';
  if (!HEX_SIGNATURE.test(signatureText)) return { ok: false, reason: 'invalid_signature' };

  const timestamp = Number.parseInt(timestampText, 10);
  const nowSeconds = Math.floor(nowMs / 1000);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return { ok: false, reason: 'stale_timestamp' };
  }

  const expected = createHmac('sha256', secret).update(`${timestampText}.${rawBody}`, 'utf8').digest();
  const provided = Buffer.from(signatureText, 'hex');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false, reason: 'invalid_signature' };
  }
  return { ok: true, timestamp };
}

function isNonEmptyString(value, maxLength = 256) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

/**
 * Parses and validates the signed `order.paid` payload after the signature has
 * been verified. The event ID in the header must match the one in the payload.
 */
export function parseOrderPaidEvent(rawBody, headerEventId) {
  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, reason: 'invalid_payload' };
  }
  if (payload.type !== 'order.paid') return { ok: false, reason: 'unsupported_event' };
  if (!isNonEmptyString(payload.id, 128)) return { ok: false, reason: 'invalid_event_id' };
  if (typeof headerEventId !== 'string' || headerEventId !== payload.id) {
    return { ok: false, reason: 'event_id_mismatch' };
  }
  const data = payload.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, reason: 'invalid_payload' };
  }
  if (typeof data.order_id !== 'string' || !ORDER_ID.test(data.order_id)) {
    return { ok: false, reason: 'invalid_order_id' };
  }
  if (!Number.isSafeInteger(data.price_units) || data.price_units <= 0) {
    return { ok: false, reason: 'invalid_price' };
  }
  if (typeof data.price !== 'string' || data.price.length > 32) {
    return { ok: false, reason: 'invalid_price' };
  }
  if (!Number.isSafeInteger(data.amount_units) || data.amount_units < 0) {
    return { ok: false, reason: 'invalid_amount' };
  }
  if (typeof data.amount !== 'string' || data.amount.length > 32) {
    return { ok: false, reason: 'invalid_amount' };
  }
  for (const field of ['network', 'token', 'tx_hash']) {
    if (!isNonEmptyString(data[field], 128)) return { ok: false, reason: 'invalid_payload' };
  }
  let paidAt = null;
  if (typeof data.paid_at === 'number' && Number.isFinite(data.paid_at) && data.paid_at > 0) {
    const date = new Date(data.paid_at);
    if (!Number.isNaN(date.getTime())) paidAt = date.toISOString();
  }
  return {
    ok: true,
    event: {
      id: payload.id,
      type: payload.type,
      data: {
        order_id: data.order_id,
        price: data.price,
        price_units: data.price_units,
        amount: data.amount,
        amount_units: data.amount_units,
        network: data.network,
        token: data.token,
        tx_hash: data.tx_hash,
      },
      paidAt,
    },
  };
}
