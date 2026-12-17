# AGENTS — hosted server repo (`iqair`)

`iqair` is a hosted free stand-in for the paid `iqair` listing: a Node 22 ESM
HTTP service (built-ins only) that the gateway at
`https://gateway.openoid.eduardoneville.com` calls as provider `iqair`.
`BRIEF.md` is normative for hosting, runtime and agent metadata; `UPSTREAM.md`
holds the historical reverse-engineering brief and input schemas; `README.md`
lists the measured gaps vs the paid listing.

## Commands

- `node --check handler.mjs server.mjs endpoints/*.mjs lib/*.mjs data/*.mjs` — syntax check changed files
- `node test/smoke.mjs` — live Open-Meteo smoke test (handlers + HTTP surface); must exit 0 and print `15 ok`
- `node test/contract.mjs` — offline contract test (no upstream); HTTP surface, OpenAPI document and input schema
- `node test/http.mjs` — offline upstream-client check (single-flight, bounded cache, timeout/cap/error typing)
- `node server.mjs` — run locally (`PORT=8080 HOST=0.0.0.0`; override `PORT` to avoid clashes)
- Contract spot check while running: `GET /health`, `GET /openapi.json`, one `POST /v1/run`

## Never change

- Endpoint ids. Handler keys are canonical `iqair--<operation>`
  (`iqair--get_city_air_quality`); the `~` spellings are accepted only through
  `ENDPOINT_ALIASES`. Keep both stable, and keep provider id `iqair`.
- Input field names (`city`, `state`, `country`, `bbox`, `zoom`), types and
  validation semantics (`ENDPOINTS[].input`).
- Response envelope: `POST /v1/run` → `{ok:true,endpoint,data}` or
  `{ok:false,error:{code,message}}`; `/health` and `/openapi.json` shapes in `BRIEF.md`.
- The upstream hosts (`air-quality-api`, `geocoding-api`, `api.open-meteo.com`).
  Nothing touches `www.iqair.com` (Vercel Security Checkpoint / 429); never add an
  iqair.com fetch or try to defeat a block, CAPTCHA, robots rule or paywall.

## Rules

- Node 22 built-ins only: no npm dependencies, no build step, ESM.
- One upstream request per handler call except `get_city_air_quality` (geocode +
  CAMS air quality + weather, 2 in parallel). Keep the 10 min cache bounded (max
  128 entries) and the batched ranking/map requests batched.
- Typed JSON only: missing values are `null`, never guessed; keep the Open-Meteo
  `sources` attribution and the descriptive User-Agent (`lib/http.mjs`).
- New endpoint: add `endpoints/…mjs`, wire it in `handler.mjs`, add its table row
  to `BRIEF.md` and its assertions to `test/smoke.mjs`.

## Where facts live

- `BRIEF.md` — identity, agent metadata, endpoint table, runtime contract, upstream, hosting, verification
- `UPSTREAM.md` — paid listing spec, origin probing, input schemas
- `README.md` — what it replaces, how to run/smoke, measured gaps vs paid
- `test/smoke.mjs` — the live assertions; `data/cities.mjs` — the bundled 120-city list

## Done

- `node --check` passes on changed files
- `node test/smoke.mjs` exits 0 and prints `15 ok` (live Open-Meteo)
- `node test/contract.mjs` exits 0 offline (no upstream)
- `git status` is clean and the commit message names the change
