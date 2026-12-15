// City air quality from Open-Meteo (CAMS model). www.iqair.com sits behind a
// Vercel Security Checkpoint, so the paid origin is not a permitted source.
import { getJson, ToolError, need, slugToName } from "../lib/http.mjs";

export const id = "iqair--get_city_air_quality";

export const input = {
  type: "object",
  additionalProperties: false,
  required: ["city", "country", "state"],
  properties: {
    city: {
      type: "string",
      description:
        "City URL slug (e.g. 'new-york-city', 'beijing', 'santiago'). Obtainable from the url field of get_live_city_ranking or get_world_air_quality results.",
    },
    country: {
      type: "string",
      description: "Country URL slug (e.g. 'usa', 'china', 'chile').",
    },
    state: {
      type: "string",
      description: "State/region URL slug (e.g. 'new-york', 'beijing', 'santiago-metropolitan').",
    },
  },
};

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const nums = (a) => a.filter((v) => typeof v === "number" && Number.isFinite(v));
const max1 = (a) => (nums(a).length ? Math.round(Math.max(...nums(a)) * 10) / 10 : null);
const mean1 = (a) => (nums(a).length ? Math.round((nums(a).reduce((s, v) => s + v, 0) / nums(a).length) * 10) / 10 : null);

// Accent-insensitive so 'sao-paulo' can still match "São Paulo".
const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const slug = (s) => fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const POLLEN = {
  alder: "alder_pollen",
  birch: "birch_pollen",
  grass: "grass_pollen",
  mugwort: "mugwort_pollen",
  olive: "olive_pollen",
  ragweed: "ragweed_pollen",
};
const CURRENT = ["us_aqi", "european_aqi", "pm2_5", "pm10", "ozone", "nitrogen_dioxide", "sulphur_dioxide", "carbon_monoxide", "dust", "uv_index"];
const HOURLY = ["us_aqi", "pm2_5", "pm10", "ozone", "nitrogen_dioxide", "sulphur_dioxide", "carbon_monoxide"];
const WEATHER = ["temperature_2m", "relative_humidity_2m", "apparent_temperature", "wind_speed_10m", "wind_direction_10m"];

async function resolvePlace(city, country, state) {
  const wanted = fold(slugToName(city)).trim();
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(slugToName(city))}&count=10&language=en&format=json`;
  const geo = await getJson(url);
  const results = Array.isArray(geo.results) ? geo.results : [];

  const exact = results.filter((r) => fold(r.name).trim() === wanted);
  // Geocoding often lacks the compound name ("New York City" -> "New York"),
  // so accept a leading-word prefix in either direction before giving up.
  const pool = exact.length
    ? exact
    : results.filter((r) => {
        const n = fold(r.name).trim();
        return n && (wanted.startsWith(`${n} `) || n.startsWith(`${wanted} `));
      });
  if (!pool.length) throw new ToolError("not_found", `no Open-Meteo geocoding match for city "${city}"`);

  const stateSlug = slug(state);
  const countrySlug = slug(country);
  const stateHit = (r) => Number(slug(r.admin1) === stateSlug);
  const countryHit = (r) =>
    Number(fold(r.country).trim() === countrySlug || fold(r.country_code).trim() === countrySlug);

  pool.sort((a, b) => stateHit(b) - stateHit(a) || countryHit(b) - countryHit(a) || (b.population || 0) - (a.population || 0));
  const r = pool[0];

  return {
    country_matches: countryHit(r) === 1,
    resolved: {
      name: r.name ?? null,
      latitude: num(r.latitude),
      longitude: num(r.longitude),
      country: r.country ?? null,
      country_code: r.country_code ?? null,
      admin1: r.admin1 ?? null,
      timezone: r.timezone ?? null,
      population: num(r.population),
    },
  };
}

export const handler = async ({ city, country, state }) => {
  const { country_matches, resolved } = await resolvePlace(city, country, state);
  need(resolved.latitude !== null && resolved.longitude !== null, "geocoding result without coordinates");

  const at = `latitude=${resolved.latitude}&longitude=${resolved.longitude}`;
  const aqUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?${at}&current=${[...CURRENT, ...Object.values(POLLEN)].join(",")}&hourly=${HOURLY.join(",")}&timezone=auto&forecast_days=7`;
  const wxUrl = `https://api.open-meteo.com/v1/forecast?${at}&current=${WEATHER.join(",")}&timezone=auto`;

  // Weather is decoration next to the AQI payload: a weather outage nulls it
  // instead of failing the whole call.
  const [aq, wx] = await Promise.all([getJson(aqUrl), getJson(wxUrl).catch(() => null)]);

  need(aq && aq.current, "air quality response without current conditions");
  need(Array.isArray(aq.hourly?.time), "air quality response without hourly series");

  const c = aq.current;
  const times = aq.hourly.time;
  const start = Math.max(0, times.findIndex((t) => t >= (c.time || "")));
  const hourly = times.slice(start, start + 24).map((time, i) => {
    const row = { time };
    for (const k of HOURLY) row[k] = num(aq.hourly[k]?.[start + i]);
    return row;
  });

  // This deployment of the air-quality endpoint has no daily variables
  // (us_aqi_max/pm2_5_max are rejected), so the daily rollup is computed from
  // the 7 days of hourly values already in hand.
  const daily = [];
  times.forEach((t, i) => {
    const date = t.slice(0, 10);
    let day = daily[daily.length - 1];
    if (!day || day.date !== date) daily.push((day = { date, rows: [] }));
    day.rows.push(i);
  });
  const dailyOut = daily.map(({ date, rows }) => ({
    date,
    us_aqi_max: max1(rows.map((i) => aq.hourly.us_aqi?.[i])),
    us_aqi_mean: mean1(rows.map((i) => aq.hourly.us_aqi?.[i])),
    pm2_5_max: max1(rows.map((i) => aq.hourly.pm2_5?.[i])),
    pm10_max: max1(rows.map((i) => aq.hourly.pm10?.[i])),
  }));

  const pollenValues = Object.fromEntries(Object.entries(POLLEN).map(([k, field]) => [k, num(c[field])]));
  const pollen = Object.values(pollenValues).some((v) => v !== null) ? pollenValues : null;

  const wc = wx?.current;
  let weather = null;
  if (wc) {
    weather = { time: wc.time ?? null };
    for (const k of WEATHER) weather[k] = num(wc[k]);
  }

  const current = { time: c.time ?? null };
  for (const k of CURRENT) current[k] = num(c[k]);

  return {
    city,
    country,
    state,
    country_matches,
    resolved,
    current,
    hourly,
    daily: dailyOut,
    pollen,
    weather,
    sources: ["open-meteo.com air quality", "open-meteo.com geocoding", "open-meteo.com forecast"],
  };
};
