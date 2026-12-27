# Security Policy

`@itstheadvanced/baileys` is an independent fork of
[WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys),
published under the maintainer's npm scope. It is not the official
`baileys` package and is not affiliated with WhatsApp or Meta.

## Reporting a vulnerability

Do not file security issues as public GitHub issues or posts.

- **Fork-specific code** (the `@itstheadvanced/baileys` package, its
  `src/extensions/` modules and this repository): use
  [GitHub Security Advisories](https://github.com/giuseakanex-cmyk/222-baileys/security/advisories/new)
  on this repository for a private report.
- **Upstream Baileys code**: follow the upstream project's security
  policy at https://github.com/WhiskeySockets/Baileys so the fix lands
  where every downstream user benefits.

Include affected version, component, impact and a minimal reproduction.
Never attach session state, credentials, tokens or `.env` files: auth
state is equivalent to a private key.

## What this package does not do

- No hidden autofollow: no channel is followed on install, import or
  connect. Newsletter follow/unfollow helpers act only when your code
  calls them with a JID you provide. No channel, group or number is
  hardcoded for promotion.
- No automatic messaging or spam: sending, broadcast and private-relay
  helpers act only on explicit calls from your code, and
  `createSocket` applies rate limiting by default.
- No added telemetry or analytics.
- No secrets in the npm tarball or repository.
- The only install script checks that Node.js is 20 or newer.

## Supported versions

Only the latest published `@itstheadvanced/baileys` release receives
security fixes. Releases from tags are published by GitHub Actions
with npm provenance attestation.
