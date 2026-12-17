// HTTP surface for this stand-in: two GETs and one POST, node:http only.
import { createServer } from "node:http";
import { ToolError } from "./lib/http.mjs";
import { validateInput } from "./lib/schema.mjs";
import { PROVIDER, ENDPOINTS, HANDLERS, ENDPOINT_ALIASES } from "./handler.mjs";

// PORT=0 is meaningful (pick a free port), so only a missing value falls back.
const PORT = process.env.PORT ? Number(process.env.PORT) : 8080;
const HOST = process.env.HOST || "0.0.0.0";
const BODY_LIMIT = 256 * 1024;
const HANDLER_TIMEOUT_MS = 20_000;
const RUN_NOTE = "Runtime entry point: POST /v1/run { endpoint, input }. The per-endpoint paths below document each input schema.";
// One row per endpoint drives both the input schema check and the handler call,
// so the two can never drift apart.
const BY_ID = new Map(ENDPOINTS.map((e) => [e.id, e]));

const send = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
  res.end(text);
};

const fail = (res, status, code, message) => send(res, status, { ok: false, error: { code, message } });

// Unexpected errors stay generic: their messages and stacks can carry fetch
// internals and the caller only needs the code.
const crash = (res, err) => {
  console.error("handler error:", err);
  const timedOut = err?.name === "TimeoutError";
  fail(res, 500, "handler_error", timedOut ? "handler timed out after 20s" : "handler failed");
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on("data", (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > BODY_LIMIT) {
        settled = true;
        reject(Object.assign(new Error("request body must be 256 KB or less"), { code: "too_large" }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });

// A handler that never settles must not hold the socket open forever.
const timeout = () =>
  new Promise((_, reject) => {
    setTimeout(() => reject(Object.assign(new Error("handler timed out"), { name: "TimeoutError" })), HANDLER_TIMEOUT_MS).unref();
  });

async function run(req, res) {
  let raw;
  try {
    raw = await readBody(req);
  } catch (err) {
    if (err.code === "too_large") return fail(res, 413, "payload_too_large", err.message);
    return fail(res, 400, "invalid_json", "could not read request body");
  }
  if (!raw.trim()) return fail(res, 400, "invalid_json", "body must be a JSON object");
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(res, 400, "invalid_json", 'body must be JSON like {"endpoint":"iqair--get_city_air_quality","input":{"city":"new-york-city","country":"usa","state":"new-york"}}');
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail(res, 400, "invalid_json", "body must be a JSON object");
  if (typeof body.endpoint !== "string" || body.endpoint === "") return fail(res, 400, "invalid_json", "endpoint must be a non-empty string");

  const id = ENDPOINT_ALIASES[body.endpoint] ?? body.endpoint;
  const endpoint = BY_ID.get(id);
  if (!endpoint) return fail(res, 404, "unknown_endpoint", "unknown endpoint");
  const input = body.input ?? {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return fail(res, 400, "invalid_json", "input must be a JSON object");
  // Schema violations are rejected before the handler runs, so a bad input never
  // reaches upstream or the cache.
  const invalid = validateInput(endpoint.input, input);
  if (invalid) return fail(res, 400, "invalid_json", invalid);

  try {
    const data = await Promise.race([HANDLERS[endpoint.id](input), timeout()]);
    send(res, 200, { ok: true, endpoint: id, data });
  } catch (err) {
    if (err instanceof ToolError) return fail(res, 422, err.code, err.message);
    crash(res, err);
  }
}

const openapi = () => ({
  openapi: "3.1.0",
  info: { title: `${PROVIDER.name} (free stand-in)`, version: "0.1.0", description: `${PROVIDER.description} ${RUN_NOTE}` },
  servers: [{ url: `http://localhost:${server.address()?.port ?? PORT}` }],
  paths: Object.fromEntries(
    ENDPOINTS.map((e) => [
      `/v1/${e.id}`,
      {
        post: {
          summary: e.name,
          description: e.description,
          requestBody: { required: true, content: { "application/json": { schema: e.input } } },
          responses: {
            200: { description: "{ ok: true, endpoint, data }" },
            422: { description: "handler rejected the input; error.code names the reason" },
          },
        },
      },
    ]),
  ),
});

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  try {
    if (pathname === "/health") {
      if (req.method !== "GET") return fail(res, 405, "method_not_allowed", "use GET /health");
      return send(res, 200, { ok: true, endpoints: ENDPOINTS.length });
    }
    if (pathname === "/openapi.json") {
      if (req.method !== "GET") return fail(res, 405, "method_not_allowed", "use GET /openapi.json");
      return send(res, 200, openapi());
    }
    if (pathname === "/v1/run") {
      if (req.method !== "POST") return fail(res, 405, "method_not_allowed", "use POST /v1/run");
      return await run(req, res);
    }
    fail(res, 404, "not_found", "no such route");
  } catch (err) {
    crash(res, err);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`${PROVIDER.id} stand-in listening on http://${HOST}:${server.address().port}`);
});
