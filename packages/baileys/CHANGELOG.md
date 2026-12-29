## 8.1.0 (candidate, not published)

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



