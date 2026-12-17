# iqair — hosted server brief

Brief v1, 2026-12-15. Hosted server `iqair` in the shared `openoid-servers` image, registered at `https://gateway.openoid.eduardoneville.com` as provider `iqair` (keyless).

## Identity

- provider id: `iqair`
- directory: `~/projects/openoid-servers/iqair`
- display name: IQAir
- replaces: the paid `iqair` catalog listing (4 endpoints, $0.01/call, x402)
- category: `data`

## Agent metadata

- keywords: air quality, aqi, air quality index, air pollution, pm2.5, pm10, city air quality, world air quality, air quality ranking, pollution map, air quality forecast, pollen, most polluted cities, cleanest cities
- aliases: iqair, airvisual, smog, city aqi, air quality map
- not_for: not IQAir's own measurements or station aggregation (CAMS model sampled at city centres; values and ranking order will differ from iqair.com); no station-level or ground-truth readings; no health recommendations; no historical readings beyond the current conditions plus hourly/daily outlook; pollen is modeled for Europe only and is `null` elsewhere; city coverage is the bundled 120-city list, with no city discovery beyond it; map points are model grid samples (`sample_count`), not monitoring stations

## Endpoints

4 endpoints, canonical ids `iqair--<operation>`. Handler keys are already
canonical; the harvested `~` spellings (`iqair--~get_city_air_quality`, …) are
accepted as aliases by the gateway and by this server's `ENDPOINT_ALIASES`. Table
generated from `handler.mjs` (first sentence of each description; input schemas
live in `UPSTREAM.md` and the gateway `/v1/inspect`).

| canonical id | name | one-line |
|---|---|---|
| `iqair--get_city_air_quality` | Get city air quality | Full air quality details for a specific city including current conditions, pollutant breakdown with concentrations, hourly and daily forecasts, weather data and pollen indices where the model publishes them. |
| `iqair--get_live_city_ranking` | Get live city rankings | Real-time global city air quality rankings sorted by AQI descending across the 120 major cities in the bundled list, with current AQI, pollutant concentrations, geographic slugs and a url path usable with get_city_air_quality. |
| `iqair--get_map_data` | Get air quality map data | Air quality samples for map visualisation. |
| `iqair--get_world_air_quality` | Get world air quality | Global air quality overview returning the top 15 most polluted and top 15 cleanest major cities worldwide. |

## Runtime contract

- `PORT` env: container sets `8080` (repo default `8080`); `HOST` env: container sets `0.0.0.0` (repo default `0.0.0.0`)
- `GET /health` → `{"ok":true,"endpoints":4}` (no provider field)
- `GET /openapi.json` → OpenAPI 3.1; one `POST /v1/<endpoint-id>` path per endpoint with its full input schema (the runtime route is still `POST /v1/run`)
- `POST /v1/run` `{"endpoint":"<id>","input":{…}}` → `200 {"ok":true,"endpoint":"<canonical id>","data":{…}}` or `{"ok":false,"error":{"code","message"}}`; `~` aliases are resolved and echoed as the canonical id
- status map: `400 invalid_json` (bad body/input), `404 unknown_endpoint`, `404 not_found` (unknown route), `405 method_not_allowed`, `413 payload_too_large` (body > 256 KB), `422` handler `ToolError` codes (`invalid_input`, `not_found`, `upstream_rate_limited`, `upstream_unreachable`, `upstream_error`, `upstream_invalid`), `500 handler_error` (unexpected error or 20 s handler timeout)
- body limit 256 KB; handler timeout 20 s; per-fetch upstream timeout 8 s, streamed 2 MB body cap
- pacing/cache: 10 min in-process cache keyed by upstream URL, max 128 entries, expired entries dropped lazily; concurrent identical upstream URLs are coalesced single-flight; one upstream request per handler call except `get_city_air_quality` (geocode + CAMS air quality + weather, 2 in parallel); `get_live_city_ranking` and `get_world_air_quality` share one batched CAMS call over the 120 city centres; `get_map_data` makes one batched CAMS call over the requested grid; worst-case handler budget is 16 s for `get_city_air_quality` (8 s geocode + 8 s parallel air quality/weather), under the gateway's 25 s request timeout

## Upstream

- hosts: `https://air-quality-api.open-meteo.com/v1/air-quality` (CAMS air-quality model), `https://geocoding-api.open-meteo.com/v1/search` (city lookup), `https://api.open-meteo.com/v1/forecast` (current weather)
- UA: `OpenoidBot/0.1 (+https://openoid.eduardoneville.com)`
- robots/ToS: nothing on `www.iqair.com` is touched — that host (including `robots.txt`) answers with a Vercel Security Checkpoint / 429, so no IQAir page or API is scraped. Open-Meteo is keyless; its data is CC BY 4.0, attribution is carried in every response's `sources`, and Open-Meteo's free-tier terms (non-commercial use) still apply — review them before commercial resale.
- quirks: city slugs are our own derivation over the bundled 120-city list, not IQAir's slug catalog; `url` paths are our own `/country/state/city` strings and not verified iqair.com URLs; lookup is by city name via the geocoder (an unknown city or a name that is not a prefix of the slug throws `not_found`); `country_matches` reports whether the geocoder name matched the slug (`usa` → "United States" reports `false`); Open-Meteo has no daily AQI variables so `daily` is rolled up from the hourly series (max/mean over the local day); pollen is Europe-only; model grid samples are not stations

## Secrets

None. Keyless; no API key, account or environment variable.

## Hosting

- compose service `iqair` in `openoid-gateway/deploy/docker-compose.yml` (project `openoid-gateway`); internal port `8080`; shared image `ghcr.io/eduardoneville/openoid-servers` (built from `deploy/Dockerfile.servers`, Node built-ins only)
- container healthcheck: `GET /health` every 15 s (Dockerfile `HEALTHCHECK`); limits 192 MB RAM / 0.5 CPU; restart `unless-stopped`; no host port published, reachable only on `openoid-gw-net`
- gateway route `https://gateway.openoid.eduardoneville.com` as provider `iqair`, keyless; registered from the generated registry at boot
- deploy/update: push the updated submodule commit to `openoid-gateway` `main`; CI rebuilds the image and runs `docker compose up -d`

## Verification

- `node test/smoke.mjs` → live Open-Meteo, all four handlers plus the HTTP surface; prints `15 ok` (measured 2026-12-15) and exits 0
- `node test/contract.mjs` → offline contract check (no upstream): `/health` body, the OpenAPI document against `ENDPOINTS`, the status map (400/404/405/413) and input schema validation; exits 0
- contract check (server running on port 8080):
  - `curl -s localhost:8080/health` → `{"ok":true,"endpoints":4}`
  - `curl -s localhost:8080/openapi.json` → OpenAPI JSON with 4 `/v1/<id>` paths
  - `curl -s -X POST localhost:8080/v1/run -H 'content-type: application/json' -d '{"endpoint":"iqair--get_city_air_quality","input":{"city":"new-york-city","country":"usa","state":"new-york"}}'` → `200` with `ok:true`, `endpoint`, numeric `data.current.us_aqi`
- both pass before the gateway registers it

## Pointers

`UPSTREAM.md` (historical reverse-engineering brief, paid listing spec, input schemas), `README.md` (run it, measured gaps vs the paid listing), `AGENTS.md` (rules for editing this repo).
