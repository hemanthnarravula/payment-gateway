// Vercel serverless entry for the Hono API.
// Deploy a Vercel project with Root Directory = repo root; `api/[...path].ts`
// is a catch-all function, so /api/* reaches the app with its original path.
// Env (project settings): DATABASE_URL (Neon/Vercel Postgres), PSP_CREDENTIALS_KEY
// (required in production), CHECKOUT_URL / APP_URL / AUTH_APP_URL / DOCS_URL (CORS
// allowlist + link building), COOKIE_DOMAIN (e.g. .example.com) when the Next apps
// live on subdomains of one custom domain.
import { handle } from "hono/vercel"

import app from "../apps/api/src/app"

export default handle(app)
