// Server-side source of truth for subscription plans.
// Prices are USD and treated 1:1 with each supported stablecoin.
// Keep in sync with the displayed prices in src/config.ts.
export const PLANS = Object.freeze({
  monthly: Object.freeze({ id: 'monthly', price: '19.99', priceUnits: 199_900, durationDays: 30 }),
  quarterly: Object.freeze({ id: 'quarterly', price: '49.99', priceUnits: 499_900, durationDays: 90 }),
});

/** Returns the plan for an untrusted plan id, or null. */
export function getPlan(planId) {
  if (typeof planId !== 'string') return null;
  return Object.prototype.hasOwnProperty.call(PLANS, planId) ? PLANS[planId] : null;
}

/** Formats integer units of 0.0001 USD as a 4-decimal string without floating point. */
export function formatUnits4(units) {
  if (!Number.isSafeInteger(units) || units < 0) return '';
  const whole = Math.floor(units / 10_000);
  const fraction = String(units % 10_000).padStart(4, '0');
  return `${whole}.${fraction}`;
}
