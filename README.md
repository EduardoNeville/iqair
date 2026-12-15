# iqair — free stand-in

Replaces the paid `iqair` listing in the Openoid catalog (4 endpoints, $0.01/call,
x402) with native free handlers served by Openoid. No key, no account, no payment:
every call works anonymously.

Data comes from the **Open-Meteo CAMS air-quality model**, its geocoder and its
weather forecast — public, keyless, and licensed CC BY 4.0 (attribution to
[Open-Meteo](https://open-meteo.com/) comes for free with every response). Nothing
here touches `www.iqair.com`: that host, including its `robots.txt`, answers with a
Vercel Security Checkpoint, and AGENTS.md forbids defeating it.

## Endpoints

| endpoint | upstream | requests per call |
| --- | --- | --- |
| `iqair--get_city_air_quality` | geocoding → CAMS air quality + weather forecast | 3 (2 in parallel) |
| `iqair--get_live_city_ranking` | one batched CAMS call over 120 city centres | 1 |
| `iqair--get_world_air_quality` | same shared call as the ranking | 0 (within 10 min) |
| `iqair--get_map_data` | one batched CAMS call over a grid inside `bbox` | 1 |

`handler.mjs` exports `{ PROVIDER, ENDPOINTS, HANDLERS, ENDPOINT_ALIASES }` in the
shape of `~/projects/openoid/src/free-data.mjs`. `ENDPOINT_ALIASES` maps the
harvested catalog ids (`iqair--~get_city_air_quality`, …) onto the canonical ids so
catalog rows resolve either way. Responses are typed JSON; responses are cached in
process for 10 minutes on the upstream URL.

## What is missing versus the paid version

- **IQAir's own numbers.** AQI comes from the CAMS model sampled at a city centre,
  not from IQAir's station aggregation. Values will differ from iqair.com, and the
  ranking order will not match IQAir's live ranking.
- **Monitoring stations.** No station-level data: no station names, ground-truth
  readings, attributions, or hot-spot resolution. `get_map_data` returns model grid
  samples (`sample_count: 1`), not station clusters — WAQI's `map/bounds` needs a
  paid token, and iqair.com is off limits.
- **Health recommendations.** Dropped. No free source publishes them and inventing
  them is a guess.
- **Follower counts** on ranking cities. Dropped.
- **IQAir's city/region/country slug catalog.** Slugs are our own derivation
  (lowercase, non-alphanumerics → `-`) over a bundled list of 120 major cities —
  not IQAir's 122, and there is no city discovery beyond that list. The `url` field
  handed back is our own `/country/state/city` path; it is *not* a verified
  iqair.com URL.
- **History.** Current conditions plus a 24-hour and 7-day outlook only. No past
  readings, no pollution maps tiles, no street-level detail.
- **Pollen outside Europe.** Open-Meteo only models pollen for Europe; the field is
  `null` elsewhere.
- **Daily AQI variables.** The air-quality endpoint has no daily AQI variables, so
  `daily` is rolled up from the hourly series (max / mean over the local day).
- **Country slug matching.** `country` is an IQAir-style slug (`usa`, not `US`), so
  `country_matches` is reported per response and is `false` for names Open-Meteo
  spells differently (`usa` → "United States").
- **City lookup is by name, not by exact slug.** An unknown city, or one whose
  geocoder name is not a prefix of the slug, throws `not_found` instead of guessing.

## Run it

```sh
node test/smoke.mjs     # live: all four handlers + the HTTP surface, prints "15 ok"
node server.mjs         # PORT=8080 by default
```

```sh
curl -s localhost:8080/health
curl -s localhost:8080/openapi.json
curl -s -X POST localhost:8080/v1/run -H 'content-type: application/json' \
  -d '{"endpoint":"iqair--get_city_air_quality","input":{"city":"new-york-city","country":"usa","state":"new-york"}}'
# -> {"ok":true,"endpoint":"iqair--get_city_air_quality","data":{...}}
```

Errors are `{ ok: false, error: { code, message } }`: `unknown_endpoint` (404),
`invalid_json` (400), a handler's `ToolError` code such as `not_found`,
`invalid_input`, `upstream_rate_limited` (422), or `handler_error` (500).

## Layout

```
handler.mjs                          PROVIDER / ENDPOINTS / HANDLERS
server.mjs                           GET /health, /openapi.json, POST /v1/run
endpoints/iqair--get_*.mjs           one module per endpoint: { id, input, handler }
endpoints/_rank-core.mjs             shared single-request ranking fetch
data/cities.mjs                      120 city centres with brief-style slugs
lib/http.mjs                         getJson/getText, User-Agent, 10 min cache, ToolError
test/smoke.mjs                       live smoke test, exits 0 and prints "N ok"
```
