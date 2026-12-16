// Offline checks for lib/http.mjs: global fetch is stubbed, no network. node test/http.mjs
import { getJson, getText, ToolError } from "../lib/http.mjs";

let passed = 0;
const check = (name, cond, detail = "") => {
  if (!cond) {
    console.error(`not ok ${passed + 1} - ${name}${detail ? `: ${detail}` : ""}`);
    process.exit(1);
  }
  passed++;
  console.log(`ok ${passed} - ${name}`);
};

const calls = new Map(); // url -> fetch count
let route = () => new Response("", { status: 200 });
globalThis.fetch = async (url, opts) => {
  calls.set(url, (calls.get(url) ?? 0) + 1);
  return route(url, opts, calls.get(url));
};

const url = (base, n) => `https://stub.test/${base}/${n}`;
const callsFor = (u) => calls.get(u) ?? 0;

// Returns true when the promise rejects with a ToolError carrying `code`,
// otherwise a printable reason.
const rejectsWith = async (promise, code) => {
  try {
    await promise;
    return "resolved";
  } catch (err) {
    return err instanceof ToolError && err.code === code ? true : `${err?.constructor?.name} code=${err?.code} message=${err?.message}`;
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Fake body without content-length headers, counting reads and cancels.
const chunkedBody = (chunks, state) => ({
  getReader() {
    let i = 0;
    return {
      read: async () => {
        state.reads = (state.reads ?? 0) + 1;
        return i < chunks.length ? { done: false, value: chunks[i++] } : { done: true };
      },
      cancel: async () => {
        state.cancelled = true;
      },
    };
  },
});

try {
  // Single-flight: concurrent identical URLs share one fetch and the JSON result.
  {
    const u = url("singleflight", 1);
    route = async () => {
      await sleep(10);
      return new Response('{"a":1}', { status: 200 });
    };
    const results = await Promise.all(Array.from({ length: 5 }, () => getJson(u)));
    check("single-flight: 5 concurrent getJson fetch once", callsFor(u) === 1, `${callsFor(u)} calls`);
    check("single-flight: all resolve the same JSON", results.every((r) => r.a === 1), JSON.stringify(results));
    const later = await getJson(u);
    check("single-flight: later call is a cache hit", later.a === 1 && callsFor(u) === 1, `${callsFor(u)} calls`);

    // Distinct URLs fetch independently.
    const [u2, u3] = [url("singleflight", 2), url("singleflight", 3)];
    route = () => new Response('{"b":2}', { status: 200 });
    await Promise.all([getJson(u2), getJson(u3)]);
    check("single-flight: distinct URLs fetch independently", callsFor(u2) === 1 && callsFor(u3) === 1);
  }

  // Failed fetch is typed, not cached and not left in flight; the next call retries.
  {
    const u = url("retry", 1);
    route = (_u, _opts, n) => {
      if (n === 1) throw new Error("connect ECONNREFUSED");
      return new Response('{"ok":true}', { status: 200 });
    };
    const first = await rejectsWith(getJson(u), "upstream_unreachable");
    check("retry: failed fetch maps to upstream_unreachable", first === true, String(first));
    const second = await getJson(u);
    check("retry: next call retries and succeeds", second.ok === true && callsFor(u) === 2, `${callsFor(u)} calls`);
    await getJson(u);
    check("retry: successful retry is then cached", callsFor(u) === 2, `${callsFor(u)} calls`);
  }

  // Non-ok and non-JSON typing.
  {
    const u429 = url("status", 429);
    route = () => new Response("slow down", { status: 429 });
    const e429 = await rejectsWith(getText(u429), "upstream_rate_limited");
    check("status: 429 maps to upstream_rate_limited", e429 === true, String(e429));

    const u500 = url("status", 500);
    route = () => new Response("oops", { status: 500 });
    const e500 = await rejectsWith(getText(u500), "upstream_error");
    check("status: 500 maps to upstream_error", e500 === true, String(e500));

    const uj = url("status", "non-json");
    route = () => new Response("not json at all", { status: 200 });
    const ej = await rejectsWith(getJson(uj), "upstream_invalid");
    check("status: non-JSON 200 maps to upstream_invalid", ej === true, String(ej));
  }

  // Streamed body over a small maxBytes cap: rejected and the reader is cancelled.
  {
    const u = url("oversize", "stream");
    const encoder = new TextEncoder();
    const chunks = Array.from({ length: 4 }, () => encoder.encode("0123456789"));
    const state = {};
    route = () => ({ ok: true, status: 200, headers: new Headers(), body: chunkedBody(chunks, state) });
    const res = await rejectsWith(getJson(u, { maxBytes: 25 }), "upstream_invalid");
    check("cap: streamed body over maxBytes maps to upstream_invalid", res === true, String(res));
    check("cap: reader cancelled before buffering the whole body", state.cancelled === true && state.reads === 3, JSON.stringify(state));
  }

  // content-length over the cap is rejected before any body byte is read.
  {
    const u = url("oversize", "content-length");
    const state = {};
    route = () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": "9999" }),
      body: chunkedBody([new TextEncoder().encode("x")], state),
    });
    const res = await rejectsWith(getJson(u, { maxBytes: 10 }), "upstream_invalid");
    check("cap: oversized content-length rejected early", res === true && (state.reads ?? 0) === 0, `${res} ${JSON.stringify(state)}`);
  }

  // Cache stays bounded at 128 entries: the oldest key is evicted and refetched.
  {
    const first = url("bound", 0);
    route = () => new Response('{"n":1}', { status: 200 });
    for (let i = 0; i < 130; i++) await getText(url("bound", i));
    await getText(first);
    check("cache: bounded at 128 entries, first URL refetched", callsFor(first) === 2, `${callsFor(first)} calls`);
  }

  // TTL expiry drops the entry and refetches.
  {
    const u = url("ttl", 1);
    route = () => new Response('{"ttl":1}', { status: 200 });
    await getText(u, { ttl: 15 });
    await sleep(35);
    await getText(u, { ttl: 15 });
    check("cache: ttl expiry refetches", callsFor(u) === 2, `${callsFor(u)} calls`);
  }

  // AbortSignal.timeout aborts the fetch and maps to upstream_unreachable.
  {
    const u = url("timeout", 1);
    route = (_u, opts) =>
      new Promise((_, reject) => {
        opts.signal.addEventListener("abort", () => reject(opts.signal.reason ?? new Error("aborted")));
      });
    // AbortSignal.timeout() is unref'd, so keep the event loop alive for it.
    const keepAlive = setTimeout(() => {}, 1_000);
    const res = await rejectsWith(getText(u, { timeoutMs: 20 }), "upstream_unreachable");
    clearTimeout(keepAlive);
    check("timeout: abort maps to upstream_unreachable", res === true, String(res));
  }

  console.log(`${passed} ok`);
} catch (err) {
  console.error("not ok - unexpected error:", err);
  process.exit(1);
}
