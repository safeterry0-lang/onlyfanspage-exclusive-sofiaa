function trimTrailingSlash(value) {
  return value.replace(/\/+$/, '');
}

function envString(name) {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

/** Checkout Worker settings (server-side only). */
export function getCheckoutConfig() {
  return {
    apiUrl: trimTrailingSlash(envString('CHECKOUT_API_URL')),
    apiKey: envString('CHECKOUT_API_KEY'),
    webhookSecret: envString('CHECKOUT_WEBHOOK_SECRET'),
  };
}

/**
 * Supabase settings. The public URL/anon key fall back to the VITE_ variables the
 * frontend already uses so only the service role key must be added for the API.
 */
export function getSupabaseConfig() {
  const url = trimTrailingSlash(envString('SUPABASE_URL') || envString('VITE_SUPABASE_URL'));
  const anonKey = envString('SUPABASE_ANON_KEY') || envString('VITE_SUPABASE_ANON_KEY');
  const serviceRoleKey = envString('SUPABASE_SERVICE_ROLE_KEY');
  return { url, anonKey, serviceRoleKey, configured: Boolean(url && serviceRoleKey) };
}
