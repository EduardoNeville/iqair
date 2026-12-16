// Offline contract test: HTTP surface, OpenAPI document and input schema checks.
// Every request below is rejected before a handler runs, so no upstream is called.
import { spawn } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { ENDPOINTS } from "../handler.mjs";
import { validateInput } from "../lib/schema.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CITY_ID = "iqair--get_city_air_quality";
const MAP_ID = "iqair--get_map_data";
const RANKING_ID = "iqair--get_live_city_ranking";
const WORLD_ID = "iqair--get_world_air_quality";
const CITY = { city: "new-york-city", country: "usa", state: "new-york" };

let passed = 0;
let server;
const killServer = () => server?.kill();
process.on("exit", killServer);

function check(name, cond, detail = "") {
  if (!cond) {
    console.error(`not ok ${passed + 1} - ${name}${detail ? `: ${detail}` : ""}`);
    process.exit(1);
  }
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

async function startServer() {
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: ROOT,
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server = child;
  return new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error(`server did not start: ${out}`)), 15_000);
    const read = (chunk) => {
      out += chunk;
      const m = out.match(/http:\/\/[^\s:]+:(\d+)/);
      if (!m) return;
      clearTimeout(timer);
      resolve(`http://127.0.0.1:${m[1]}`);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read); // a crash before listen must not wait out the timer
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited ${code}: ${out}`));
    });
  });
}

// A local socket can still be aborted between listen and the first request on a
// loaded host; one transport retry keeps that from reading as a server bug.
const request = async (base, path, init) => {
  const go = () => fetch(`${base}${path}`, init);
  try {
    return await go();
  } catch {
    return await go();
  }
};

const run = (base, body) =>
  request(base, "/v1/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function expectError(name, resPromise, status, code, messagePart = "") {
  const res = await resPromise;
  const body = await res.json();
  check(
    name,
    res.status === status &&
      body?.ok === false &&
      body?.error?.code === code &&
      typeof body?.error?.message === "string" &&
      body.error.message.includes(messagePart),
    `${res.status} ${JSON.stringify(body)}`,
  );
}

const schemaOf = (id) => ENDPOINTS.find((e) => e.id === id).input;
const citySchema = schemaOf(CITY_ID);
const mapSchema = schemaOf(MAP_ID);

check("schema: valid city input passes", validateInput(citySchema, CITY) === null);
check(
  "schema: ranking and world accept extra properties",
  validateInput(schemaOf(RANKING_ID), { anything: 1 }) === null &&
    validateInput(schemaOf(WORLD_ID), { anything: 1 }) === null,
);
check(
  "schema: map zoom integer in 1..20 passes",
  [1, 6, 20].every((zoom) => validateInput(mapSchema, { zoom }) === null),
);
check(
  "schema: map zoom 0, 21, 2.5 or '5' fails",
  [0, 21, 2.5, "5"].every((zoom) => typeof validateInput(mapSchema, { zoom }) === "string"),
);
check(
  "schema: city with an extra or non-string field fails",
  typeof validateInput(citySchema, { ...CITY, extra: 1 }) === "string" &&
    typeof validateInput(citySchema, { ...CITY, city: 7 }) === "string",
);

try {
  const base = await startServer();
  const port = Number(new URL(base).port);

  const healthText = await (await request(base, "/health", {})).text();
  check('server: /health body is exactly {"ok":true,"endpoints":4}', healthText === '{"ok":true,"endpoints":4}', healthText);

  const doc = await (await request(base, "/openapi.json", {})).json();
  check("openapi: openapi is 3.1.0", doc.openapi === "3.1.0", String(doc.openapi));
  const serverUrl = new URL(doc.servers?.[0]?.url ?? "http://localhost");
  check(
    "openapi: servers url carries the bound non-zero port",
    port > 0 && Number(serverUrl.port) === port,
    doc.servers?.[0]?.url,
  );
  const paths = Object.keys(doc.paths ?? {});
  check(
    "openapi: exactly the 4 /v1/<endpoint-id> paths matching ENDPOINTS",
    paths.length === 4 &&
      paths.length === ENDPOINTS.length &&
      ENDPOINTS.every((e) => paths.includes(`/v1/${e.id}`)),
    paths.join(","),
  );
  check(
    "openapi: every requestBody schema deep-equals the endpoint input",
    ENDPOINTS.every((e) =>
      isDeepStrictEqual(doc.paths?.[`/v1/${e.id}`]?.post?.requestBody?.content?.["application/json"]?.schema, e.input),
    ),
  );

  await expectError("server: unknown route is 404 not_found", request(base, "/nope", {}), 404, "not_found");
  await expectError(
    "server: POST /health is 405 method_not_allowed",
    request(base, "/health", { method: "POST" }),
    405,
    "method_not_allowed",
  );
  await expectError(
    "server: PUT /openapi.json is 405 method_not_allowed",
    request(base, "/openapi.json", { method: "PUT" }),
    405,
    "method_not_allowed",
  );
  await expectError(
    "server: GET /v1/run is 405 method_not_allowed",
    request(base, "/v1/run", {}),
    405,
    "method_not_allowed",
  );

  await expectError("server: invalid JSON body is 400 invalid_json", run(base, "{"), 400, "invalid_json");
  await expectError("server: empty body is 400 invalid_json", run(base, ""), 400, "invalid_json");
  await expectError("server: JSON array body is 400 invalid_json", run(base, [1, 2]), 400, "invalid_json");
  await expectError("server: missing endpoint is 400 invalid_json", run(base, { input: {} }), 400, "invalid_json");
  await expectError(
    "server: non-string endpoint is 400 invalid_json",
    run(base, { endpoint: 42, input: {} }),
    400,
    "invalid_json",
  );
  await expectError(
    "server: empty-string endpoint is 400 invalid_json",
    run(base, { endpoint: "", input: {} }),
    400,
    "invalid_json",
  );
  await expectError(
    "server: non-object input is 400 invalid_json",
    run(base, { endpoint: CITY_ID, input: "nope" }),
    400,
    "invalid_json",
  );
  await expectError(
    "server: array input is 400 invalid_json",
    run(base, { endpoint: CITY_ID, input: [] }),
    400,
    "invalid_json",
  );
  await expectError(
    "server: unknown endpoint id is 404 unknown_endpoint",
    run(base, { endpoint: "iqair--nope", input: {} }),
    404,
    "unknown_endpoint",
  );

  await expectError(
    "schema: city missing required fields is 400 invalid_json naming the field",
    run(base, { endpoint: CITY_ID, input: { city: "new-york-city" } }),
    400,
    "invalid_json",
    "country",
  );
  await expectError(
    "schema: city with an extra field is 400 invalid_json",
    run(base, { endpoint: CITY_ID, input: { ...CITY, extra: 1 } }),
    400,
    "invalid_json",
    "extra",
  );
  await expectError(
    "schema: city with a non-string field is 400 invalid_json",
    run(base, { endpoint: CITY_ID, input: { ...CITY, city: 7 } }),
    400,
    "invalid_json",
    "city",
  );
  await expectError(
    "schema: map with an extra field is 400 invalid_json",
    run(base, { endpoint: MAP_ID, input: { extra: 1 } }),
    400,
    "invalid_json",
    "extra",
  );
  await expectError(
    "schema: map bbox non-string is 400 invalid_json",
    run(base, { endpoint: MAP_ID, input: { bbox: 123 } }),
    400,
    "invalid_json",
    "bbox",
  );
  for (const zoom of [0, 21, 2.5, "5"]) {
    await expectError(
      `schema: map zoom ${JSON.stringify(zoom)} is 400 invalid_json`,
      run(base, { endpoint: MAP_ID, input: { zoom } }),
      400,
      "invalid_json",
      "zoom",
    );
  }
  await expectError(
    "schema: tilde alias resolves before validation",
    run(base, { endpoint: "iqair--~get_city_air_quality", input: { ...CITY, city: 7 } }),
    400,
    "invalid_json",
    "city",
  );

  const big = JSON.stringify({ endpoint: RANKING_ID, input: { pad: "x".repeat(300 * 1024) } });
  await expectError("server: body over 256 KB is 413 payload_too_large", run(base, big), 413, "payload_too_large");

  console.log(`${passed} ok`);
} finally {
  killServer();
}
