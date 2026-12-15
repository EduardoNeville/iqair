import { rankCities } from "./_rank-core.mjs";

export const id = "iqair--get_live_city_ranking";

export const input = { type: "object", additionalProperties: true, properties: {} };

export async function handler() {
  const cities = await rankCities();
  return { updated_at: new Date().toISOString(), count: cities.length, cities };
}
