// Shared API-Sports client for football and basketball.
export function createProvider({ name, baseUrl, key, quota, ttlCache = new Map(), fetchFn = fetch }) {
  return async function get(endpoint, params = {}, ttlMs = 15 * 60e3) {
    if (!key) return { ok: false, error: 'API key not set' };
    const url = new URL(endpoint, baseUrl.replace(/\/?$/, '/'));
    Object.entries(params).sort().forEach(([k, v]) => url.searchParams.set(k, v));
    const id = `${name}:${url}`, hit = ttlCache.get(id);
    if (hit && Date.now() - hit.at < ttlMs) return { ok: true, data: hit.data, cached: true, fetchedAt: hit.at };
    const fallback = error => hit
      ? { ok: true, data: hit.data, cached: true, stale: true, fetchedAt: hit.at, error }
      : { ok: false, error };
    if (!quota.reserve(name)) return fallback('Daily quota threshold reached');
    try {
      const res = await fetchFn(url, { headers: { 'x-apisports-key': key }, signal: AbortSignal.timeout(10000) });
      quota.sync(name, res.headers.get('x-ratelimit-requests-remaining'));
      const body = await res.json();
      const errs = Object.values(body.errors || {});
      if (!res.ok || errs.length) return fallback(errs.join('; ') || `HTTP ${res.status}`);
      ttlCache.set(id, { data: body.response, at: Date.now() });
      return { ok: true, data: body.response, cached: false, fetchedAt: Date.now() };
    } catch (e) { return fallback(e.message); }
  };
}
