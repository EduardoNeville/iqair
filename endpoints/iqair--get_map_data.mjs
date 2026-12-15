// IQAir's map feed needs a station source we may not use: WAQI map/bounds wants a paid
// token and iqair.com sits behind a Vercel checkpoint. Stand-in samples the keyless CAMS
// model grid, so these are model samples, not monitoring stations.
import { getJson, need, ToolError } from "../lib/http.mjs";

const AIR_QUALITY = "https://air-quality-api.open-meteo.com/v1/air-quality";
const CURRENT = "us_aqi,european_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide";
const MAX_POINTS = 64; // keeps the whole viewport in one upstream request
const NODES_PER_DEG = 10; // CAMS cells are 0.1 deg; query its nodes so reply coords match ours

export const id = "iqair--get_map_data";

export const input = {
  type: "object",
  additionalProperties: false,
  properties: {
    bbox: {
      type: "string",
      description:
        "Bounding box as comma-separated string: minLng,minLat,maxLng,maxLat (e.g. '-122.5,37.0,-121.5,38.0'). Omitting returns global data.",
    },
    zoom: {
      type: "integer",
      minimum: 1,
      maximum: 20,
      description:
        "Map zoom level (1-20). Higher values return more granular clusters with fewer stations per cluster.",
    },
  },
};

function parseBbox(raw) {
  const fail = (message) => new ToolError("invalid_input", message);
  if (typeof raw !== "string") throw fail("bbox must be a string 'minLng,minLat,maxLng,maxLat'");
  const parts = raw.split(",");
  if (parts.length !== 4) throw fail("bbox must hold exactly four numbers: minLng,minLat,maxLng,maxLat");
  const n = parts.map((s) => (s.trim() === "" ? NaN : Number(s)));
  if (!n.every(Number.isFinite)) throw fail("bbox values must all be finite numbers");
  const [minLng, minLat, maxLng, maxLat] = n;
  if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90)
    throw fail("bbox longitude must be -180..180 and latitude -90..90");
  if (minLng >= maxLng || minLat >= maxLat) throw fail("bbox min must be less than max");
  return { minLng, minLat, maxLng, maxLat };
}

// Grid nodes are integer multiples of 0.1 deg, so every sample sits exactly on a CAMS
// cell and the cluster coordinates we return are the ones the model reported.
function grid(box, zoom) {
  // 1e-9 absorbs 0.3*10 === 2.9999999999999996, which would drop a node on the edge.
  // East of 179.9 the API answers 179.9 or -180 depending on latitude, so stop there.
  const lon0 = Math.ceil(box.minLng * NODES_PER_DEG - 1e-9);
  const lon1 = Math.min(1799, Math.floor(box.maxLng * NODES_PER_DEG + 1e-9));
  const lat0 = Math.ceil(box.minLat * NODES_PER_DEG - 1e-9);
  const lat1 = Math.floor(box.maxLat * NODES_PER_DEG + 1e-9);

  let step = Math.max(1, Math.ceil(20 / 2 ** zoom * NODES_PER_DEG));
  const shape = () => [
    Math.max(0, Math.floor((lon1 - lon0) / step) + 1),
    Math.max(0, Math.floor((lat1 - lat0) / step) + 1),
  ];
  let cols, rows;
  while (([cols, rows] = shape()), cols * rows > MAX_POINTS) step *= 2;

  const points = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      points.push({
        lat: (lat0 + row * step) / NODES_PER_DEG,
        lon: (lon0 + col * step) / NODES_PER_DEG,
      });
    }
  }
  return { cols, rows, spacing_deg: step / NODES_PER_DEG, points };
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export async function handler({ bbox, zoom } = {}) {
  const box = bbox == null || bbox === "" ? null : parseBbox(bbox);
  const z = zoom == null ? 6 : Number(zoom);
  if (!Number.isFinite(z)) throw new ToolError("invalid_input", "zoom must be a number");
  const level = Math.min(20, Math.max(1, Math.trunc(z)));

  const world = box ?? { minLng: -180, minLat: -90, maxLng: 180, maxLat: 90 };
  const g = grid(world, level);

  const clusters = [];
  if (g.points.length) {
    const lats = g.points.map((p) => p.lat).join(",");
    const lons = g.points.map((p) => p.lon).join(",");
    const reply = await getJson(
      `${AIR_QUALITY}?latitude=${lats}&longitude=${lons}&current=${CURRENT}&timezone=UTC`,
    );
    const items = Array.isArray(reply) ? reply : [reply];
    need(items.length === g.points.length, `air-quality returned ${items.length} of ${g.points.length} grid samples`);

    // The reply is in request order; a sample that is not the node we asked for means the
    // order cannot be trusted, so fail typed instead of mislabeling a cluster.
    items.forEach((item, i) => {
      const p = g.points[i];
      need(
        Math.abs(num(item?.latitude) - p.lat) <= 0.01 && Math.abs(num(item?.longitude) - p.lon) <= 0.01,
        `air-quality sample ${i} is not the requested point`,
      );
      const aqi = num(item.current?.us_aqi);
      if (aqi === undefined) return;
      const cluster = { lat: p.lat, lon: p.lon, aqi, sample_count: 1 };
      const cur = item.current;
      if (num(cur.european_aqi) !== undefined) cluster.eu_aqi = cur.european_aqi;
      if (num(cur.pm2_5) !== undefined) cluster.pm2_5 = cur.pm2_5;
      if (num(cur.pm10) !== undefined) cluster.pm10 = cur.pm10;
      clusters.push(cluster);
    });
  }

  return {
    bbox: box && {
      min_lng: box.minLng,
      min_lat: box.minLat,
      max_lng: box.maxLng,
      max_lat: box.maxLat,
    },
    zoom: level,
    grid: { cols: g.cols, rows: g.rows, spacing_deg: g.spacing_deg, points: g.points.length },
    clusters,
  };
}
