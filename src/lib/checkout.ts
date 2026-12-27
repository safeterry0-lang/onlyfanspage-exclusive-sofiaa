export type SubscriptionPlanId = 'monthly' | 'quarterly';

export type CheckoutStartResult =
  | { ok: true; checkoutUrl: string }
  | { ok: false; code: string; message: string };

export type SubscriptionStatus = {
  plan: SubscriptionPlanId;
  active: boolean;
  active_until: string;
};

export type CheckoutOrderStatus = {
  order_id: string;
  plan: SubscriptionPlanId;
  status: 'pending' | 'paid' | 'failed';
  price: string;
  paid_at: string | null;
  created_at: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readSubscription(value: unknown): SubscriptionStatus | null {
  if (!isRecord(value)) return null;
  if (value.plan !== 'monthly' && value.plan !== 'quarterly') return null;
  if (typeof value.active !== 'boolean' || typeof value.active_until !== 'string') return null;
  return { plan: value.plan, active: value.active, active_until: value.active_until };
}

function readOrder(value: unknown): CheckoutOrderStatus | null {
  if (!isRecord(value)) return null;
  if (typeof value.order_id !== 'string' || typeof value.price !== 'string') return null;
  if (value.plan !== 'monthly' && value.plan !== 'quarterly') return null;
  if (value.status !== 'pending' && value.status !== 'paid' && value.status !== 'failed') return null;
  return {
    order_id: value.order_id,
    plan: value.plan,
    status: value.status,
    price: value.price,
    paid_at: typeof value.paid_at === 'string' ? value.paid_at : null,
    created_at: typeof value.created_at === 'string' ? value.created_at : null,
  };
}

/** Asks the site's own API to create a checkout order for the signed-in user. */
export async function startCheckout(plan: SubscriptionPlanId, accessToken: string): Promise<CheckoutStartResult> {
  try {
    const response = await fetch('/api/checkout/order', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ plan }),
    });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok && isRecord(data) && typeof data.checkout_url === 'string') {
      return { ok: true, checkoutUrl: data.checkout_url };
    }
    const error = isRecord(data) && isRecord(data.error) ? data.error : null;
    const code = error && typeof error.code === 'string' ? error.code : 'checkout_failed';
    const message = error && typeof error.message === 'string'
      ? error.message
      : 'Checkout is temporarily unavailable. Please try again.';
    return { ok: false, code, message };
  } catch {
    return { ok: false, code: 'network_error', message: 'Checkout is temporarily unavailable. Please try again.' };
  }
}

/** Reads the signed-in user's subscription status (and optionally one of their orders). */
export async function fetchCheckoutStatus(
  accessToken: string,
  orderId?: string,
): Promise<{ subscription: SubscriptionStatus | null; order: CheckoutOrderStatus | null } | null> {
  try {
    const params = new URLSearchParams();
    if (orderId) params.set('order_id', orderId);
    const query = params.toString();
    const response = await fetch(`/api/checkout/status${query ? `?${query}` : ''}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return null;
    const data: unknown = await response.json().catch(() => null);
    if (!isRecord(data)) return null;
    return { subscription: readSubscription(data.subscription), order: readOrder(data.order) };
  } catch {
    return null;
  }
}
