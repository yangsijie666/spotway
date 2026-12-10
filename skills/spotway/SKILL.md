---
name: spotway
description: Operate SpotWay (标点旅行) trips via the `spotway` CLI. Use when reading or editing a user's SpotWay trip, days, checklist items (shopping/food/attraction/stay/transport), backup locations, item docs, daily schedule, anomaly checks, budget summary, media assets, FX rates, or CLI auth sessions.
---

Drive the `spotway` binary with `--json` for structured output. Run `spotway <group> <subcommand> --help` for exact flags instead of guessing options.

## 1. Check auth and recover on exit code 3

1. Verify session before mutating data: `spotway --json auth status` (alias `auth me`).
2. Exit codes are deterministic: `0` success, `1` runtime/server error, `2` invalid arguments, `3` authentication required.
3. On exit code `3`, run `spotway auth login` (or `spotway auth login --no-browser` in headless terminals). Relay the printed user code and browser URL to the user so they confirm authorization (and redeem any invite code on the `/cli-auth` page if waitlisted). Resume once `spotway --json auth status` returns `0`.
4. Read credentials only through `spotway` (`SPOTWAY_TOKEN` or `0600` `~/.config/spotway/credentials.json`). Keep raw `spw_` tokens and `credentials.json` contents out of logs, prompts, and replies.

## 2. Command groups

| Group | Subcommands |
|---|---|
| `auth` | `login`, `status` (`me`), `logout`, `sessions list`, `sessions revoke <session-id>` |
| `trip` | `show`, `update` |
| `day` | `list`, `add`, `update <day>`, `delete <day>` |
| `item` | `list`, `show <id>`, `create`, `update <id>`, `delete <id>`, `backup add\|remove\|swap`, `doc show\|set\|append\|toggle-todo` |
| `schedule` | `show`, `assign <day> <ids...>`, `unassign <ids...>`, `check` |
| `budget` | `summary [--currency <CODE>]` |
| `media` | `upload <file>`, `list`, `url <media-id>`, `download <media-id> -o <path>` |
| `fx` | `rates`, `convert <amount> --from <CUR> --to <CUR>` |

Global flags: `--json` and `--server <URL>` (defaults to `SPOTWAY_SERVER` or `https://spotway.app`). Day selectors accept `Day 1..N`, `1..N`, or day UUID.

## 3. POI lookup and coordinates

Locate places using your own web/map search tools first, then pass resolved coordinates straight to `spotway item create`, `spotway item update`, or `spotway item backup add`:

- Pass `--coord-system gcj02` when coordinates come from Amap / Tencent / Chinese map sources; `spotway` silently converts Mainland China coordinates to WGS-84 before submitting (overseas, Hong Kong, Macau, and Taiwan coordinates pass through unchanged).
- Omit `--coord-system` (defaults to `wgs84`) for Google Maps, OpenStreetMap, or GPS coordinates.
- The backend automatically derives IANA `timezone` from `(lat, lng)`; omit manual timezone fields.

## 4. Domain rules to preserve

- **Five categories**: `shopping`, `food`, `attraction`, `stay`, `transport`.
  - Backup locations (`item backup add|remove|swap`) apply only to `shopping` and `food`. `swap` exchanges location, open hours, closed days, and (for `food`) rating as a whole package.
  - `rating` (`0.5`–`5.0`) applies only to `food` and `stay`.
  - `per_capita` applies only to `food` and `attraction` as reference price; `budget summary` counts only `estimated_spend` of scheduled items and excludes `per_capita`.
  - Multi-day `stay` items use `--day` (check-in) and `--checkout-day` (check-out), splitting `total` evenly across nights or using `nightly` per-night rates; checkout day carries `0` room spend.
  - `transport` uses main location as origin and `--dest-lat`/`--dest-lng` as destination.
- **Schedule verification**: After batching schedule edits, run `spotway --json schedule check` to surface all 6 single-stop anomalies (closed day, outside open hours including overnight `+1` slots, early check-in, late check-out, outside reception hours, unlocated) and cross-timezone time conflicts.
- **Media limits & safety**: `media upload` enforces the 10 MiB limit locally before uploading. `media download` fetches presigned objects without sending `Authorization` headers.
- **Rich docs**: Pass structured payloads via `--json-input` (inline JSON, `@file.json`, or `-` for stdin) when creating/updating complex items, and use `item doc set|append|toggle-todo` for block notes and checklists.
