// IQAir's live ranking is a curated city list read from iqair.com, which now answers with a
// Vercel checkpoint, so the stand-in reads the keyless CAMS model for the same city centres.
import { getJson, need } from "../lib/http.mjs";
import { CITY_LIST } from "../data/cities.mjs";

const AIR_QUALITY = "https://air-quality-api.open-meteo.com/v1/air-quality";
const CURRENT = "us_aqi,european_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide";
const ALIGN_DEG = 0.5; // CAMS answers at its nearest 0.1 deg cell; wider drift means the order is not ours

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

// One request carries every city: the API takes parallel coordinate lists and replies in
// request order. `url` is our own slug path, not a live iqair.com URL.
export async function rankCities() {
  const lats = CITY_LIST.map((c) => c.lat).join(",");
  const lons = CITY_LIST.map((c) => c.lon).join(",");
  const reply = await getJson(
    `${AIR_QUALITY}?latitude=${lats}&longitude=${lons}&current=${CURRENT}&timezone=UTC`,
  );
  need(
    Array.isArray(reply) && reply.length === CITY_LIST.length,
    `air-quality returned ${Array.isArray(reply) ? reply.length : "a non-array"} of ${CITY_LIST.length} cities`,
  );

  const rows = [];
  reply.forEach((item, i) => {
    const c = CITY_LIST[i];
    need(
      Math.abs(num(item?.latitude) - c.lat) <= ALIGN_DEG &&
        Math.abs(num(item?.longitude) - c.lon) <= ALIGN_DEG,
      `air-quality entry ${i} is not ${c.city} (${c.lat},${c.lon})`,
    );
    const aqi = num(item.current?.us_aqi);
    if (aqi === undefined) return; // cells outside CAMS coverage come back null; skip, do not guess
    const row = {
      city: c.city,
      state: c.state,
      country: c.country,
      url: `/${c.country}/${c.state}/${c.city}`,
      aqi,
    };
    for (const [key, field] of [
      ["eu_aqi", "european_aqi"],
      ["pm2_5", "pm2_5"],
      ["pm10", "pm10"],
      ["ozone", "ozone"],
      ["nitrogen_dioxide", "nitrogen_dioxide"],
      ["sulphur_dioxide", "sulphur_dioxide"],
      ["carbon_monoxide", "carbon_monoxide"],
    ]) {
      const v = num(item.current?.[field]);
      if (v !== undefined) row[key] = v;
    }
    row.latitude = c.lat;
    row.longitude = c.lon;
    rows.push(row);
  });

  rows.sort((a, b) => b.aqi - a.aqi);
  return rows.map((r, i) => ({ rank: i + 1, ...r }));
}
