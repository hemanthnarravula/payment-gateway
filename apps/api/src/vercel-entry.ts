// Vercel serverless entry for the Hono API. esbuild bundles this to the repo-root api/handler.js via pnpm vercel:bundle (committed); root vercel.json rewrites /api/* to it.
// pg-api project: Root Directory = apps/api; this catch-all function serves /api/*
// with the original path. Env (project settings): DATABASE_URL (Neon/Vercel
// Postgres), PSP_CREDENTIALS_KEY (required in production), CHECKOUT_URL / APP_URL /
// AUTH_APP_URL / DOCS_URL (CORS allowlist + link building), COOKIE_DOMAIN (e.g.
// .example.com) when the Next apps live on subdomains of one custom domain.
import { handle } from "hono/vercel"

import app from "./app"

// Vercel's Node runtime calls the default export as `(req, res) => void` and
// ignores a returned Response, so expose the Hono handler fetch-style.
const handler = handle(app)
export const fetch = handler
export default { fetch: handler }
