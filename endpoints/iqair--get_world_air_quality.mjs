import { rankCities } from "./_rank-core.mjs";

export const id = "iqair--get_world_air_quality";

export const input = { type: "object", additionalProperties: true, properties: {} };

const TOP = 15;

export async function handler() {
  const cities = await rankCities();
  const n = Math.min(TOP, cities.length);
  // The list is AQI descending, so the cleanest tail is re-reversed to rank 1 = cleanest.
  const cleanest = cities.slice(-n).reverse().map((c, i) => ({ ...c, rank: i + 1 }));
  return {
    updated_at: new Date().toISOString(),
    most_polluted: cities.slice(0, n),
    cleanest,
  };
}
