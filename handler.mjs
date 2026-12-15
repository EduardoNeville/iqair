// Free stand-in for the paid `iqair` listing: four typed handlers over Open-Meteo
// CAMS air quality, its geocoder and its weather forecast. www.iqair.com answers
// with a Vercel Security Checkpoint, so nothing here is scraped.
import * as cityAirQuality from "./endpoints/iqair--get_city_air_quality.mjs";
import * as liveCityRanking from "./endpoints/iqair--get_live_city_ranking.mjs";
import * as mapData from "./endpoints/iqair--get_map_data.mjs";
import * as worldAirQuality from "./endpoints/iqair--get_world_air_quality.mjs";

export const PROVIDER = {
  id: "iqair",
  name: "IQAir",
  description:
    "Credential-free stand-in for IQAir built on the Open-Meteo CAMS air-quality model, its geocoder and its weather forecast: city AQI with hourly and daily outlooks, global city rankings and map grid samples. No key, no account.",
  url: "https://www.iqair.com",
  docs_url: "https://open-meteo.com/en/docs/air-quality-api",
};

// Catalog order and text from BRIEF.md, not alphabetical: it is what the paid listing
// publishes. The clauses we cannot serve (health recommendations, follower counts,
// station counts) are trimmed rather than advertised and missing.
const row = (mod, name, description) => ({
  id: mod.id,
  provider: PROVIDER.id,
  name,
  description,
  price_micros: 0,
  category: "data",
  tags: ["free", "no-markup", "air-quality"],
  handler: mod.id,
  input: mod.input,
});

export const ENDPOINTS = [
  row(
    cityAirQuality,
    "Get city air quality",
    "Full air quality details for a specific city including current conditions, pollutant breakdown with concentrations, hourly and daily forecasts, weather data and pollen indices where the model publishes them. City, state, and country are URL slugs in the style of the url field of ranking endpoints (e.g. '/usa/new-york/new-york-city' yields country='usa', state='new-york', city='new-york-city'). Health recommendations are not part of this free stand-in.",
  ),
  row(
    liveCityRanking,
    "Get live city rankings",
    "Real-time global city air quality rankings sorted by AQI descending across the 120 major cities in the bundled list, with current AQI, pollutant concentrations, geographic slugs and a url path usable with get_city_air_quality.",
  ),
  row(
    mapData,
    "Get air quality map data",
    "Air quality samples for map visualisation. Returns grid clusters with AQI and pollutant values within the specified bounding box; these are points on the air-quality model grid, not monitoring stations, and each carries a sample_count. Higher zoom levels produce more granular clusters. Useful for building air quality heatmaps.",
  ),
  row(
    worldAirQuality,
    "Get world air quality",
    "Global air quality overview returning the top 15 most polluted and top 15 cleanest major cities worldwide. Each city entry includes current AQI, geographic identifiers, and a URL slug path usable with get_city_air_quality. Data updates hourly.",
  ),
];

export const HANDLERS = {
  [cityAirQuality.id]: cityAirQuality.handler,
  [liveCityRanking.id]: liveCityRanking.handler,
  [mapData.id]: mapData.handler,
  [worldAirQuality.id]: worldAirQuality.handler,
};

// The harvested catalog ids carry the brief's tilde (`iqair--~get_city_air_quality`).
// Deriving them keeps the two spellings from drifting apart.
export const ENDPOINT_ALIASES = Object.fromEntries(
  ENDPOINTS.map((e) => [e.id.replace(/^(iqair)--/, "$1--~"), e.id]),
);

const unwired = ENDPOINTS.filter((e) => typeof HANDLERS[e.id] !== "function").map((e) => e.id);
const endless = Object.keys(HANDLERS).filter((id) => !ENDPOINTS.some((e) => e.id === id));
if (unwired.length || endless.length) {
  throw new Error(
    `handler wiring mismatch: no handler for [${unwired.join(", ")}]; no endpoint for [${endless.join(", ")}]`,
  );
}
