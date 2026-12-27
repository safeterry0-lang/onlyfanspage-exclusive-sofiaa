import { getSupabaseConfig } from './config.js';

/**
 * Verifies a Supabase access token from the Authorization header by asking
 * Supabase Auth who the user is. Returns null for any missing or invalid token.
 */
export async function getAuthenticatedUser(request) {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const token = match[1].trim();
  if (!token || token.length > 4096) return null;
  const { url, anonKey } = getSupabaseConfig();
  if (!url || !anonKey) return null;
  let response;
  try {
    response = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: anonKey, authorization: `Bearer ${token}` },
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  let user;
  try {
    user = await response.json();
  } catch {
    return null;
  }
  if (!user || typeof user !== 'object' || typeof user.id !== 'string' || user.id.length === 0) {
    return null;
  }
  return { id: user.id, email: typeof user.email === 'string' ? user.email : null };
}

/**
 * Minimal PostgREST client using the service role key. Server-side only: the key
 * bypasses row level security, so it must never reach the browser.
 */
export async function supabaseRest(path, options = {}) {
  const { url, serviceRoleKey } = getSupabaseConfig();
  if (!url || !serviceRoleKey) throw new Error('supabase_service_not_configured');
  const { method = 'GET', query, body, prefer } = options;
  const target = new URL(`${url}/rest/v1/${path}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) target.searchParams.set(key, String(value));
    }
  }
  const headers = {
    apikey: serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
    accept: 'application/json',
  };
  if (prefer) headers.prefer = prefer;
  const init = { method, headers };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await fetch(target.toString(), init);
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { ok: response.ok, status: response.status, data };
}

/** Calls a Postgres function exposed through PostgREST. */
export async function supabaseRpc(name, args) {
  return supabaseRest(`rpc/${encodeURIComponent(name)}`, { method: 'POST', body: args });
}
