import { randomUUID } from 'node:crypto';
import { getCheckoutConfig, getSupabaseConfig } from '../_lib/config.js';
import { errorResponse, jsonResponse } from '../_lib/http.js';
import { getPlan } from '../_lib/plans.js';
import { getAuthenticatedUser, supabaseRest } from '../_lib/supabase.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

const ORDERS_TABLE = 'checkout_orders';

function isAllowedCheckoutUrl(value, apiUrl) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const target = new URL(value);
    const base = new URL(apiUrl);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;
    if (target.origin !== base.origin) return false;
    return /^\/checkout\/[a-f0-9]{32,64}$/.test(target.pathname);
  } catch {
    return false;
  }
}

async function markFailed(orderId, reason) {
  try {
    await supabaseRest(ORDERS_TABLE, {
      method: 'PATCH',
      query: { id: `eq.${orderId}` },
      body: { status: 'failed', last_error: reason.slice(0, 120), updated_at: new Date().toISOString() },
      prefer: 'return=minimal',
    });
  } catch {
    // Best effort; the customer never received a checkout URL for this order.
  }
}

/**
 * POST /api/checkout/order
 *
 * Signed-in customers only (Supabase access token). Creates a local order with a
 * server-generated ID, asks the checkout Worker to create the matching order with
 * its own API key, and returns the unguessable checkout URL to open.
 */
export async function POST(request) {
  const user = await getAuthenticatedUser(request);
  if (!user) return errorResponse(401, 'unauthorized', 'Sign in to start checkout.');

  if (!getSupabaseConfig().configured) {
    return errorResponse(503, 'checkout_not_configured', 'Checkout is not configured yet.');
  }
  const checkout = getCheckoutConfig();
  if (!checkout.apiUrl || !checkout.apiKey) {
    return errorResponse(503, 'checkout_not_configured', 'Checkout is not configured yet.');
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, 'invalid_request', 'Request body must be valid JSON.');
  }
  const plan = getPlan(body && typeof body === 'object' && !Array.isArray(body) ? body.plan : null);
  if (!plan) return errorResponse(400, 'unknown_plan', 'Choose a valid subscription plan.');

  const orderId = randomUUID();
  const nowIso = new Date().toISOString();
  try {
    const created = await supabaseRest(ORDERS_TABLE, {
      method: 'POST',
      body: {
        id: orderId,
        user_id: user.id,
        plan: plan.id,
        price_units: plan.priceUnits,
        status: 'pending',
        created_at: nowIso,
        updated_at: nowIso,
      },
      prefer: 'return=minimal',
    });
    if (!created.ok) throw new Error(`order_insert_${created.status}`);
  } catch {
    return errorResponse(500, 'storage_error', 'Could not start checkout. Please try again.');
  }

  let workerResponse;
  try {
    workerResponse = await fetch(`${checkout.apiUrl}/api/orders`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${checkout.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ order_id: orderId, price: plan.price }),
    });
  } catch {
    workerResponse = null;
  }
  let workerData = null;
  if (workerResponse) {
    try {
      workerData = await workerResponse.json();
    } catch {
      workerData = null;
    }
  }
  if (!workerResponse || (workerResponse.status !== 200 && workerResponse.status !== 201)) {
    await markFailed(orderId, `worker_status_${workerResponse ? workerResponse.status : 'network'}`);
    return errorResponse(502, 'checkout_unavailable', 'Checkout is temporarily unavailable. Please try again shortly.');
  }
  const checkoutUrl = workerData && typeof workerData === 'object' ? workerData.checkout_url : null;
  if (!isAllowedCheckoutUrl(checkoutUrl, checkout.apiUrl)) {
    await markFailed(orderId, 'unexpected_checkout_url');
    return errorResponse(502, 'checkout_unavailable', 'Checkout is temporarily unavailable. Please try again shortly.');
  }

  try {
    await supabaseRest(ORDERS_TABLE, {
      method: 'PATCH',
      query: { id: `eq.${orderId}` },
      body: { checkout_url: checkoutUrl, updated_at: new Date().toISOString() },
      prefer: 'return=minimal',
    });
  } catch {
    // The Worker order and URL are valid; do not block the customer over this bookkeeping write.
  }

  return jsonResponse(201, {
    order_id: orderId,
    checkout_url: checkoutUrl,
    plan: plan.id,
    price: plan.price,
    status: 'pending',
  });
}
