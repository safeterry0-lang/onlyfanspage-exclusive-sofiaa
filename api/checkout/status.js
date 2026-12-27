import { getSupabaseConfig } from '../_lib/config.js';
import { errorResponse, jsonResponse } from '../_lib/http.js';
import { formatUnits4 } from '../_lib/plans.js';
import { getAuthenticatedUser, supabaseRest } from '../_lib/supabase.js';

export const config = { runtime: 'nodejs', maxDuration: 10 };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/checkout/status[?order_id=<uuid>]
 *
 * Signed-in customers only. Returns the caller's subscription entitlement and,
 * when an order_id owned by the caller is supplied, that order's status.
 */
export async function GET(request) {
  const user = await getAuthenticatedUser(request);
  if (!user) return errorResponse(401, 'unauthorized', 'Sign in to view subscription status.');
  if (!getSupabaseConfig().configured) {
    return errorResponse(503, 'checkout_not_configured', 'Checkout is not configured yet.');
  }

  const orderId = new URL(request.url).searchParams.get('order_id');

  try {
    const entitlementResult = await supabaseRest('checkout_entitlements', {
      method: 'GET',
      query: { user_id: `eq.${user.id}`, select: 'plan,active_until,last_order_id,updated_at' },
    });
    if (!entitlementResult.ok) throw new Error(`entitlement_read_${entitlementResult.status}`);
    let subscription = null;
    const entitlement = Array.isArray(entitlementResult.data) ? entitlementResult.data[0] : null;
    if (entitlement && typeof entitlement.active_until === 'string') {
      const untilMs = Date.parse(entitlement.active_until);
      if (Number.isFinite(untilMs)) {
        subscription = {
          plan: entitlement.plan,
          active: untilMs > Date.now(),
          active_until: entitlement.active_until,
        };
      }
    }

    let order = null;
    if (orderId && UUID.test(orderId)) {
      const orderResult = await supabaseRest('checkout_orders', {
        method: 'GET',
        query: {
          id: `eq.${orderId}`,
          user_id: `eq.${user.id}`,
          select: 'id,plan,status,price_units,paid_at,created_at',
        },
      });
      if (!orderResult.ok) throw new Error(`order_read_${orderResult.status}`);
      const row = Array.isArray(orderResult.data) ? orderResult.data[0] : null;
      if (row) {
        order = {
          order_id: row.id,
          plan: row.plan,
          status: row.status,
          price: typeof row.price_units === 'number' ? formatUnits4(row.price_units) : '',
          paid_at: row.paid_at ?? null,
          created_at: row.created_at ?? null,
        };
      }
    }

    return jsonResponse(200, { subscription, order });
  } catch {
    return errorResponse(500, 'storage_error', 'Could not load subscription status.');
  }
}
