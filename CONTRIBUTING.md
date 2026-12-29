# Contributing

Thanks for helping make `@itstheadvanced/baileys` better. This is an
independent fork of WhiskeySockets/Baileys; protocol fixes that also
apply upstream are welcome there too, so every downstream user benefits.

## Issues

- Search existing issues first, then open one with: package version,
  Node/Bun version, a minimal reproduction and the exact error.
- Never attach session state, credentials, tokens or `.env` files.
  Auth state is equivalent to a private key.
- Security problems do not belong in public issues: see
  [SECURITY.md](./SECURITY.md).

## Pull requests

- Keep changes focused and backwards compatible. The public API surface
  is checked by an API Gate on every release; breaking changes fail the
  gate and need an explicit discussion first.
- Match the existing style: TypeScript strict, tabs, single quotes, no
  semicolons, comments only where they explain why.
- Add or update tests for behavior changes. The core suite, the
  extensions tests and the link-preview/SSRF tests must all pass.
- No new runtime dependency without a strong reason, and never a
  dependency that reintroduces `link-preview-js`, `cheerio` or
  `domutils`. Optional features belong behind optional peer
  dependencies, loaded on demand.
- Nothing may act on a WhatsApp account by itself: no autofollow, no
  promotional messages, no telemetry, no credential watermarking.
  Helpers act only when the caller's code invokes them.

## Release cadence

`latest` is the stable channel. Releases are batched and predictable:
changes accumulate, pass the full test suite and the API Gate, and ship
with a changelog entry. Experimental work goes out under
pre-release/canary dist-tags first and is promoted only after real
usage. The exception is a verified security fix, which ships as soon
as it is ready. Please do not ask for a same-day patch release for a
non-security change; it will ride the next stable release.

## Development

```bash
pnpm install
pnpm build
pnpm test
```

Node.js 20+ is required (22.5+ for the built-in SQLite auth state).
