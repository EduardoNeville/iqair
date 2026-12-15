# IQAir (`iqair`) — UPSTREAM — reverse-engineering brief (historical)

Generated 2026-12-14 from `~/projects/openoid/data/catalog.json` and
`data/harvest/details.jsonl`. Everything below was measured from this host; re-verify before trusting it.

## What the paid listing sells

Real-time and historical air quality worldwide, including live city rankings and pollution maps.

- catalog: **4 endpoints**, `access: x402`, billed x402 on eip155:8453, eip155:143
- price range: 0.01 – 0.01 USD per call
- the marketplace documents it at `https://parse.bot/marketplace/iqair-com-api` — a generated scraper page, not an API

## The origin

- base URLs: `https://www.iqair.com`, `https://website-api.airvisual.com`
- wall: rate limited — 429

| url | measured 2026-12-14 | note |
|---|---|---|
| `https://www.iqair.com/us/usa/new-york/new-york` | 429 text/html 21237B | Vercel rate limit, retry with pacing |
| `https://www.iqair.com/robots.txt` | 200 | read before crawling |

## What the workspace already verified

- verdict: **none** — City air quality (AQI, pollutants), rankings, forecasts, pollen, health recommendations, map clusters
- no-route reason: Requires API key (incorrect_api_key error on keyless calls).
- `keyless` Open-Meteo Air Quality API — https://air-quality-api.open-meteo.com/v1/air-quality (200, 684B) CAMS/EEA data. PM10, PM2.5, CO, NO2, SO2, O3, dust, UV. Global. No key. Hourly + daily forecast.
- `keyless` World Air Quality Index (WAQI) — https://api.waqi.info/feed/{city}/ (200, 2268B) Demo token 'demo' works for limited calls. Real-time AQI for 10000+ stations. Requires token param (demo works).

## The specification you must reproduce

### `iqair--~get_city_air_quality`
- **Get city air quality** — `GET /get_city_air_quality`
- price: $0.0100 (fixed), category `data`, tags `weather`
- Full air quality details for a specific city including current conditions, pollutant breakdown with concentrations, hourly and daily forecasts, weather data, pollen indices, and health recommendations. City, state, and country are URL slugs found in the url field of ranking endpoints (e.g. '/usa/new-york/new-york-city' yields country='usa', state='new-york', city='new-york-city').
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "country": {
    "description": "Country URL slug (e.g. 'usa', 'china', 'chile').",
    "type": "string"
   },
   "city": {
    "description": "City URL slug (e.g. 'new-york-city', 'beijing', 'santiago'). Obtainable from the url field of get_live_city_ranking or get_world_air_quality results.",
    "type": "string"
   },
   "state": {
    "description": "State/region URL slug (e.g. 'new-york', 'beijing', 'santiago-metropolitan').",
    "type": "string"
   }
  },
  "required": [
   "city",
   "country",
   "state"
  ]
 }
}
```
### `iqair--~get_live_city_ranking`
- **Get live city rankings** — `GET /get_live_city_ranking`
- price: $0.0100 (fixed), category `data`, tags `weather`
- Real-time global city air quality rankings sorted by AQI descending. Returns up to 122 major cities with current AQI values, geographic metadata, and follower counts. Updates hourly.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `iqair--~get_map_data`
- **Get air quality map data** — `GET /get_map_data`
- price: $0.0100 (fixed), category `data`, tags `weather`
- Air quality station clusters for map visualization. Returns geographic clusters with aggregated AQI values and station counts within the specified bounding box. Higher zoom levels produce more granular clusters. Useful for building air quality heatmaps.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "bbox": {
    "description": "Bounding box as comma-separated string: minLng,minLat,maxLng,maxLat (e.g. '-122.5,37.0,-121.5,38.0'). Omitting returns global data.",
    "type": "string"
   },
   "zoom": {
    "description": "Map zoom level (1-20). Higher values return more granular clusters with fewer stations per cluster.",
    "type": "integer"
   }
  }
 }
}
```
### `iqair--~get_world_air_quality`
- **Get world air quality** — `GET /get_world_air_quality`
- price: $0.0100 (fixed), category `data`, tags `weather`
- Global air quality overview returning the top 15 most polluted and top 15 cleanest major cities worldwide. Each city entry includes current AQI, geographic identifiers, and a URL slug path usable with get_city_air_quality. Data updates hourly.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
