import { defineConfig } from "drizzle-kit"

export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/db/schema.ts", "../../packages/auth/src/schema.ts"],
  out: "./drizzle",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgres://hemanthnarravula@localhost:5432/pg_app",
  },
})
