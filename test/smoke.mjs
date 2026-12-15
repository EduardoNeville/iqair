// Live smoke test: every handler group plus the HTTP surface. node test/smoke.mjs
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ENDPOINTS, HANDLERS } from "../handler.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CITY = { city: "new-york-city", country: "usa", state: "new-york" };
const BBOX = "-122.5,37.0,-121.5,38.0";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isAqi = (v) => isNum(v) && v >= 0 && v <= 500;
const isSlug = (v) => typeof v === "string" && v !== "";
const rankable = (c) => isSlug(c?.city) && isSlug(c?.state) && isSlug(c?.country) && isSlug(c?.url) && isNum(c?.aqi);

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
const post = async (base, body) => {
  const req = () =>
    fetch(`${base}/v1/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    return await req();
  } catch {
    return req();
  }
};

try {
  const city = await HANDLERS["iqair--get_city_air_quality"](CITY);
  check("city: current.us_aqi is a number 0..500", isAqi(city.current?.us_aqi), String(city.current?.us_aqi));
  const hourly = city.hourly ?? [];
  check(
    "city: hourly is a non-empty array of {time, us_aqi}",
    hourly.length > 0 && hourly.every((h) => typeof h.time === "string" && isNum(h.us_aqi)),
    `${hourly.length} rows`,
  );
  check(
    "city: resolved.latitude within 0.5 of 40.71",
    Math.abs(city.resolved?.latitude - 40.71) <= 0.5,
    String(city.resolved?.latitude),
  );

  const ranking = await HANDLERS["iqair--get_live_city_ranking"]({});
  const cities = ranking.cities ?? [];
  check("live ranking: more than 50 cities", cities.length > 50, `${cities.length} cities`);
  check("live ranking: every city carries city/state/country/url/aqi", cities.every(rankable));
  check(
    "live ranking: aqi is non-increasing",
    cities.every((c, i) => i === 0 || c.aqi <= cities[i - 1].aqi),
    `${cities.findIndex((c, i) => i > 0 && c.aqi > cities[i - 1].aqi)} out of order`,
  );

  const world = await HANDLERS["iqair--get_world_air_quality"]({});
  check("world: most_polluted has 15 cities", world.most_polluted?.length === 15, String(world.most_polluted?.length));
  check("world: cleanest has 15 cities", world.cleanest?.length === 15, String(world.cleanest?.length));
  check(
    "world: every entry carries city/state/country/url/aqi",
    [...(world.most_polluted ?? []), ...(world.cleanest ?? [])].every(rankable),
  );

  const map = await HANDLERS["iqair--get_map_data"]({ bbox: BBOX, zoom: 10 });
  const clusters = map.clusters ?? [];
  check("map: clusters are non-empty", clusters.length > 0, `${clusters.length} clusters`);
  check(
    "map: every cluster sits inside the bbox",
    clusters.every((c) => isNum(c.lat) && isNum(c.lon) && c.lon >= -122.5 && c.lon <= -121.5 && c.lat >= 37 && c.lat <= 38),
  );
  check(
    "map: every cluster has numeric aqi and sample_count >= 1",
    clusters.every((c) => isNum(c.aqi) && isNum(c.sample_count) && c.sample_count >= 1),
  );

  const base = await startServer();
  const health = await (await fetch(`${base}/health`)).json();
  check("server: /health reports ok and 4 endpoints", health.ok === true && health.endpoints === ENDPOINTS.length, JSON.stringify(health));

  const runRes = await post(base, { endpoint: "iqair--~get_city_air_quality", input: CITY });
  const runBody = await runRes.json();
  check(
    "server: POST /v1/run resolves the tilde alias and returns the city payload",
    runRes.status === 200 && runBody.ok === true && runBody.endpoint === "iqair--get_city_air_quality" && isAqi(runBody.data?.current?.us_aqi),
    `${runRes.status} ${JSON.stringify(runBody).slice(0, 200)}`,
  );

  const bogus = await post(base, { endpoint: "iqair--nope", input: {} });
  const bogusBody = await bogus.json();
  check(
    "server: unknown endpoint is 404 unknown_endpoint",
    bogus.status === 404 && bogusBody.ok === false && bogusBody.error?.code === "unknown_endpoint",
    `${bogus.status} ${JSON.stringify(bogusBody)}`,
  );

  console.log(`${passed} ok`);
} finally {
  killServer();
}
