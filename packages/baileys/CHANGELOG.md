# 9.0.0

Security hardening, Identity Engine, safe mentions, production kit, doctor and security audit. Drop-in compatible with 8.x; removed exports: 0.

## 8.1.1

No breaking changes. API Gate: PASS (0 breaking).

* **link-preview:** OpenGraph/Twitter metadata and the document title are
  now parsed internally from the fetched HTML. The optional
  `link-preview-js` peer dependency is removed, together with its
  `cheerio`/`domutils` chain (Socket advisories on `domutils@3.2.2`).
  Link previews keep working with no extra dependency: `og:title`,
  `og:description`, `og:image` (relative URLs resolved), Twitter card
  fallbacks, `<title>` and meta description fallbacks, HTML entity
  decoding. Fetching stays SSRF-guarded on every redirect hop (localhost
  and private/link-local addresses refused, including at connect time),
  with the existing timeout and 2 MB HTML cap; parsing is head-only with
  capped tag count/size. `audio-decode` and `baileys-voip` optional peers
  are unchanged.

## 8.1.0

Additive only, no breaking changes. New utilities are opt-in and add no
listeners, timers or overhead when not enabled.

* Socket Health Score and telemetry hook: read-only snapshot with ACK and
  keepalive latency, offline queue, recent retries, errors, 429 responses
  and disconnects, classified healthy, degraded or critical.
* Protocol Doctor: `runDoctor`, `formatDoctor` and the `baileys-doctor`
  bin. Read-only, opens no session, reports auth folders only as counts,
  size and JSON parseability.
* Anonymized Replay Engine and Fixture Kit: sanitized event recording and
  local fixture replay for CI without an account.
* DX helpers: E164 normalization, pairing code XXXX-XXXX formatting and
  parsing, `IdentityRegistry` with username/LID/PN collision refusal, and
  a group metadata TTL cache with single-flight de-duplication.
* README rewritten with upstream comparison, security posture, five
  copy-paste examples and honest limits.

## 7.0.2 (2026-12-04)


### Bug Fixes

Security release. See the [v7.0.2 release notes](https://github.com/WhiskeySockets/Baileys/releases/tag/v7.0.2) for the advisories and behavior changes.

* **link-preview:** only decode bodies of 2xx responses ([c148bc3](https://github.com/WhiskeySockets/Baileys/commit/c148bc3d19d9f7c50645c27798d2e76f52f3cdd3))




## 9.1.0
- IdentityEngine LRU/TTL, resilient kit, redactSecrets, doctor JSON, TypeScript dispatcher fix.

## 9.1.1
- Diagnostics for optional extension hooks; docs aligned to kit scope. EncodingNode remains upstream.
