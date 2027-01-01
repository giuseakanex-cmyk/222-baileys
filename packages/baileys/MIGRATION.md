# Migration 8.x to 9.0.0

Drop-in compatible. Removed: 0. Renamed/broken: 0. New opt-in kit: IdentityEngine, sendSafeMention, queue, reconnect, deduper, abortable subprocess.

Release packaging must use `pnpm publish` so workspace protocol dependencies are rewritten before registry upload.
