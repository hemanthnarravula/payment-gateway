<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Project rules

## Layout

- `apps/web` — Next.js 16 frontend. `apps/api` — Hono API on :3001 with Drizzle + PostgreSQL. `packages/ui` — the `@workspace/ui` design system (shadcn/base-ui primitives + `globals.css`).
- Run everything with `pnpm dev` (turbo starts web on :3000 and api on :3001). After changes, gate with `pnpm typecheck && pnpm lint`.

## Components

- Add UI components with the shadcn CLI from `apps/web`: `pnpm exec shadcn add <name> -y -o`. They land in `packages/ui/src/components/`.
- Compose pages from `@workspace/ui/components/<name>` primitives; when a control is missing, add it via the CLI instead of hand-rolling one.
- App-level shared pieces (page headers, app shell) live in `apps/web/components/` and import as `@/components/...`.
- Extra registry `@dashboardblocks` is configured in `apps/web/components.json` (style `base-lyra`). Find items with `pnpm exec shadcn search @dashboardblocks -q <term> --json`, add with `pnpm exec shadcn add @dashboardblocks/<name> -y -o`.

## App shell

- The sidebar shell lives in the root layout via `apps/web/components/app-layout.tsx` (`SidebarLayout` from `@/components/dashboardblocks/app-shell`; nav config and `usePathname` live there). Pages under `app/` render content only — new routes get the sidebar for free. Give pages a title with the shared `PageHeader` component.

## API (`apps/api`)

- Hono routes live in `src/routes/` and mount in `src/index.ts`. Drizzle schema in `src/db/schema.ts`, client in `src/db/index.ts`.
- Postgres is local Homebrew on :5432, database `pg_app`; `DATABASE_URL`/`PORT` in `apps/api/.env` (gitignored). Migrations: `pnpm --filter api db:generate` then `pnpm --filter api db:migrate`. drizzle-kit prompts interactively on possible table renames and hangs non-TTY — on a dev DB, reset the schema and regenerate instead.
- New resource checklist: table in schema → generate + migrate → zod schemas + CRUD router in `src/routes/<resource>.ts` → mount at `/api/<resource>` → types + fetch helper in `apps/web/lib/api.ts`.

## Web ↔ API

- Browser code calls same-origin `/api/*`; `apps/web/next.config.ts` rewrites it to the Hono server (`API_URL` env, default `http://localhost:3001`). Server Components fetch `${API_URL}/api/...` directly (see `apps/web/lib/api.ts`); Next 16 `fetch` is uncached by default, so data pages set `export const dynamic = "force-dynamic"`.

## Style

- Prettier: no semicolons, double quotes, sorted Tailwind classes (`pnpm format`). Tailwind v4 is CSS-first — theme tokens live in `packages/ui/src/styles/globals.css`.
