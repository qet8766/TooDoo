# CLAUDE.md

Guidance for Claude Code working in this repo.

## Project

TooDoo is an always-on-top Electron desktop overlay for task management with global hotkey quick-add popups. Heat-based priority (scorching > hot > warm > cool) plus a "Timed" category for deadline tasks with D-day markers. Includes a "Notetank" notes feature.

**Single-user app.** One person, one Supabase account. No registration, multi-tenancy, or account-switching. Don't design for multi-user scenarios — auth exists only for cross-device sync.

## Commands

```bash
npm run dev              # Vite + Electron
npm run build            # tsc + vite build
npm run electron:build   # full production build
npm run lint             # ESLint (type-aware; mobile/ lints separately)
npm run format           # Prettier write
npm run typecheck        # tsc -b (app + node + tests projects)
npm run test             # Vitest
npx vitest run tests/main/categories.test.ts  # single test
```

## Architecture

Electron three-process model with path aliases `@main`, `@preload`, `@renderer`, `@shared`:

- `src/main/` — window lifecycle, IPC handlers, global shortcuts, JSON persistence
- `src/preload/` — context bridge exposing typed `window.toodoo` API
- `src/renderer/` — React UI, HashRouter: `/toodoo`, `/quick-add`, `/notetank`, `/note-editor`
- `src/shared/` — types, IPC channel constants, category definitions

**IPC.** Channel names in `src/shared/ipc.ts`. Main registers via a single `handle(channel, handler, onSuccess?)` in `src/main/ipc-factory.ts` — pass `broadcastTaskChange` / `broadcastNotesChange` as `onSuccess` for mutation channels, omit for reads. `onSuccess` is skipped when the handler returns a failed `Result<T>`. Renderers subscribe via `window.toodoo.onTasksChanged()`.

**Windows.** Two types (`src/main/windows/base.ts`): `overlay` (frameless, transparent, always-on-top, resizable) and `popup` (appears at cursor). Singleton per type. Overlay + notetank share one window via hash routing; quick-add and note-editor are separate popups.

**Data.** Desktop stores one atomic document at `app.getPath('userData')/data/sync-v2.json`; mobile stores the same document in AsyncStorage at `@toodoo/sync-v2`. `src/shared/sync-repository.ts` serializes writes and saves the cached server rows and durable outbox together before publishing changes. Shared `tasks-model.ts` and `notes-model.ts` contain domain CRUD. Mutations return `Result<T>`. Failed writes must not change visible state. Unreadable sync data fails closed; never reset an unreadable outbox to empty.

**Soft delete.** All entities use `deletedAt?: number`. `getTasks()`/`getNotes()` filter tombstones; mutating fns guard against operating on deleted records.

**Sort order.** Tasks use `fractional-indexing` — `sortOrder` is a **string**, compared with raw `<`/`>` (NOT `localeCompare`). Add/reorder mutates only the one task. Legacy numeric values auto-migrate via `sanitizeTasks()`.

## Sync (`src/main/db/sync/`)

Supabase project `envrmnyjyxwqhmfpvajd`. Tables: `tasks`, `project_notes`, `notes`. RLS by `auth.uid() = user_id`. Timezone `Asia/Seoul`. Auth user `qet8766@naver.com`.

- **Protocol v2 (breaking change):** migration `003_revision_sync.sql` adds revisions and makes `sync_apply` the only authenticated write path. Legacy clients become read-only. Old desktop files and mobile keys remain untouched for recovery. The new store starts with a cloud download, never a timestamp-derived upload.
- **Local edits:** only explicit mutations enter the durable outbox. Each immutable operation has a UUID, entity/table, base server revision, and payload. Queued edits to one item form a revision sequence. Project notes queue independently of their parent.
- **Server:** `sync_apply` atomically checks the expected revision and increments it. A per-user operation ledger makes retries idempotent and retains the previous row for recovery. No unconditional upserts, hard deletes, or client-controlled revisions. The protected function checks `auth.uid()` and parent ownership; normal clients only have SELECT access to tables.
- **Downloads:** paginated reads update cached server rows by revision. Visible state overlays pending edits, so downloads cannot erase offline work. `updatedAt` is for display, never conflict resolution or dirty detection.
- **Conflicts:** retain both copies and block uploads for that entity. Sync controls let the user keep the cloud copy or submit the local copy against the displayed cloud revision. Another concurrent edit causes another conflict.
- **Lifecycle:** synchronize after edits, startup/sign-in, focus/foreground, reconnect, and every 30 seconds while active. The shared runner serves both platforms. Only show `synced` after uploads and downloads succeed, with no pending operations or conflicts.
- **Type mappers** in `src/shared/supabase-types.ts` handle camelCase↔snake_case and Unix ms↔ISO. `scheduledDate` uses **local (KST) midnight**, not UTC.
- **Auth:** email/password, session persisted to `{userData}/auth-session.json`. IPC: `auth:*`, `sync:*` exposed via `window.toodoo.auth.*` / `window.toodoo.sync.*`.

## Timed tasks & scorching mode

Timed tasks (violet) are deadline-based, sorted soonest-first with D-day markers (see `src/shared/category-calculator.ts`). They never mix into heat categories. Alt+Shift+T quick-add includes a date picker.

When any scorching task exists, the overlay hides heat categories (shows scorching + timed only), disables focus-mode minimize, and auto-expands if minimized.

## Hotkeys

Alt+Shift+ `Q`/`W`/`E`/`R`/`T` → quick-add scorching/hot/warm/cool/timed. Alt+Shift+`N` → note editor.

## Testing

Vitest with two projects: `main` (node env, `tests/main/`) and `renderer` (jsdom, `tests/renderer/`). Global Electron/fs/crypto mocks in `tests/setup.ts`. `mockReset: true` between tests. Console silenced unless `DEBUG` is set. Tests are type-checked via `tsconfig.test.json` (part of `tsc -b`). CI (`.github/workflows/ci.yml`) runs lint, format check, typecheck, and tests.

## Style

- Prettier: no semicolons, single quotes, trailing commas, 120 cols
- Vite: main as ESM (`main.mjs`), preload as CJS (`preload.cjs`)
- Korean public holidays hardcoded in `src/shared/holidays.ts`
