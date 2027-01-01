import fs from 'node:fs';
import path from 'node:path';

// Sportmonks Football API v3 HTTP client with persistent TTL cache, stale fallback, and quota guard.
export function createProvider({
  name,
  baseUrl,
  key,
  quota,
  ttlCache = new Map(),
  cacheFile = null,
  fetchFn = fetch,
}) {
  if (cacheFile) {
    try {
      if (fs.existsSync(cacheFile)) {
        const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        const cutoff = Date.now() - 48 * 60 * 60e3;
        for (const [k, v] of Object.entries(raw || {})) {
          if (v && typeof v === 'object' && v.at >= cutoff && !ttlCache.has(k)) {
            ttlCache.set(k, v);
          }
        }
      }
    } catch {
      // Ignore corrupt cache file
    }
  }

  let saveTimer = null;
  const schedulePersist = () => {
    if (!cacheFile || saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        const dir = path.dirname(cacheFile);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const obj = {};
        const cutoff = Date.now() - 48 * 60 * 60e3;
        for (const [k, v] of ttlCache.entries()) {
          if (v && v.at >= cutoff) obj[k] = v;
        }
        fs.writeFileSync(cacheFile, JSON.stringify(obj));
      } catch {
        // Ignore write errors
      }
    }, 300);
    saveTimer.unref?.();
  };

  return async function get(endpoint, params = {}, ttlMs = 15 * 60e3) {
    if (!key) return { ok: false, error: 'Sportmonks API token not set' };
    const cleanEndpoint = String(endpoint).replace(/^\/+/, '');
    const url = new URL(cleanEndpoint, baseUrl.replace(/\/?$/, '/'));
    Object.entries(params)
      .sort()
      .forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          url.searchParams.set(k, String(v));
        }
      });

    const id = `${name}:${url}`;
    const hit = ttlCache.get(id);
    if (hit && Date.now() - hit.at < ttlMs) {
      return { ok: true, data: hit.data, pagination: hit.pagination ?? null, cached: true, fetchedAt: hit.at };
    }

    const fallback = error =>
      hit
        ? { ok: true, data: hit.data, pagination: hit.pagination ?? null, cached: true, stale: true, fetchedAt: hit.at, error }
        : { ok: false, error };

    if (!quota.reserve(name)) return fallback('Daily quota threshold reached');

    try {
      const res = await fetchFn(url, {
        headers: {
          Authorization: key,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(12000),
      });

      const limitHeader = Number(res.headers.get('x-ratelimit-requests-limit'));
      const remainingHeader = res.headers.get('x-ratelimit-requests-remaining');
      if (Number.isFinite(limitHeader) && remainingHeader !== null && limitHeader === quota.status(name).limit) {
        quota.sync(name, remainingHeader);
      }

      const body = await res.json();
      if (!res.ok) {
        const msg = body?.message || body?.error || `HTTP ${res.status}`;
        return fallback(msg);
      }

      const payload = Array.isArray(body?.data) ? body.data : (body?.data ?? body?.response ?? []);
      const pagination = body?.pagination ?? null;
      const now = Date.now();
      ttlCache.set(id, { data: payload, pagination, at: now });
      schedulePersist();
      return { ok: true, data: payload, pagination, cached: false, fetchedAt: now };
    } catch (e) {
      return fallback(e.message);
    }
  };
}
