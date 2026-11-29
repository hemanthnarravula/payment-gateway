import { serve } from "@hono/node-server"

import app from "./app"
import { startSessionExpirySweeper } from "./lib/sweeper"

const port = Number(process.env.PORT ?? 3001)

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`API listening on http://localhost:${info.port}`)
})

// mark stale checkout sessions expired + fire checkout.session.expired webhooks
startSessionExpirySweeper()

export type { AppType } from "./app"
export default app
