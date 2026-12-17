// Shared HTTP + cache for the endpoint handlers. Node 22 built-ins only.
// Every handler imports from here so one cache and one User-Agent serve them all.
export const UA = 'OpenoidBot/0.1 (+https://openoid.eduardoneville.com)';

export class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const cache = new Map(); // url -> { at, ttl, text }
const inFlight = new Map(); // url -> Promise<string>
const CACHE_MAX = 128;

// Last write wins and expired entries are dropped lazily: a handful of keys is
// all the smoke test and normal use ever produce, so no LRU bookkeeping.
function remember(url, text, ttl) {
  for (const [k, v] of cache) if (Date.now() - v.at > v.ttl) cache.delete(k);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(url, { at: Date.now(), ttl, text });
}

const tooLarge = (maxBytes) => new ToolError('upstream_invalid', `upstream body over ${maxBytes} bytes`);

// Never buffer more than maxBytes: reject on an oversized content-length up
// front, then read the stream and cancel it the moment the cap is crossed.
async function readBounded(res, maxBytes) {
  const declared = Number(res.headers?.get?.('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    try {
      await res.body?.cancel?.();
    } catch {}
    throw tooLarge(maxBytes);
  }
  if (!res.body) return '';

  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        try {
          await reader.cancel();
        } catch {}
        throw tooLarge(maxBytes);
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof ToolError) throw err;
    throw new ToolError('upstream_unreachable', `upstream body read failed: ${err.message}`);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function getText(url, { accept = '*/*', timeoutMs = 8_000, maxBytes = 2_000_000, ttl = 600_000 } = {}) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.text;

  // Concurrent callers for the same URL share one upstream request; failures
  // leave the map without caching anything so a later call retries.
  const pending = inFlight.get(url);
  if (pending) return pending;

  const promise = (async () => {
    let res;
    try {
      res = await fetch(url, {
        headers: { 'user-agent': UA, accept },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new ToolError('upstream_unreachable', `upstream fetch failed: ${err.message}`);
    }

    // A timeout or reset during the body read rejects with a DOMException/undici
    // error, so it needs the same typed handling as the connect above.
    const text = await readBounded(res, maxBytes);
    if (!res.ok) {
      const code = res.status === 429 ? 'upstream_rate_limited' : 'upstream_error';
      throw new ToolError(code, `upstream ${res.status} for ${new URL(url).host}${new URL(url).pathname}`);
    }

    remember(url, text, ttl);
    return text;
  })();

  inFlight.set(url, promise);
  try {
    return await promise;
  } finally {
    inFlight.delete(url);
  }
}

export async function getJson(url, opts = {}) {
  const text = await getText(url, { accept: 'application/json', ...opts });
  try {
    return JSON.parse(text);
  } catch {
    throw new ToolError('upstream_invalid', 'upstream returned a non-JSON body');
  }
}

// Upstream JSON can still be the wrong shape; fail typed instead of leaking a
// TypeError from inside a mapper.
export function need(cond, message) {
  if (!cond) throw new ToolError('upstream_invalid', message);
}

// URL slugs in the brief are lowercase words joined by '-'; geocoders want spaces.
export const slugToName = (s) => String(s || '').replace(/-/g, ' ').trim();
