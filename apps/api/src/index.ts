import { serve } from "@hono/node-server"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { logger } from "hono/logger"

import { transactionsRoute } from "./routes/transactions"

const app = new Hono()

app.use("*", logger())
app.use("/api/*", cors())

app.get("/health", (c) =>
  c.json({ status: "ok", time: new Date().toISOString() }),
)

app.route("/api/transactions", transactionsRoute)

app.notFound((c) => c.json({ error: "Not found" }, 404))

app.onError((err, c) => {
  console.error("Unhandled error:", err)
  return c.json({ error: "Internal server error" }, 500)
})

const port = Number(process.env.PORT ?? 3001)

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`API listening on http://localhost:${info.port}`)
})

export type AppType = typeof app
export default app
