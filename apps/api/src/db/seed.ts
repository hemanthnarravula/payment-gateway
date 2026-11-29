import { eq } from "drizzle-orm"

import { db } from "./index"
import { memberships, organizations, ssoClients, users } from "./schema"

// Seeds the default organization and the SSO client for the main web app.
async function main() {
  const [org] = await db
    .insert(organizations)
    .values({ name: "Acme", slug: "acme" })
    .onConflictDoNothing({ target: organizations.slug })
    .returning()
  const acme = org ?? (await db.select().from(organizations).where(eq(organizations.slug, "acme")).limit(1))[0]
  if (!acme) throw new Error("failed to seed org")

  await db
    .insert(ssoClients)
    .values({
      clientId: "web",
      name: "Main web app",
      redirectUris: ["http://localhost:3000"],
    })
    .onConflictDoNothing({ target: ssoClients.clientId })

  // Make every existing user an owner of Acme (dev convenience).
  const allUsers = await db.select().from(users)
  for (const user of allUsers) {
    await db
      .insert(memberships)
      .values({ orgId: acme.id, userId: user.id, role: "owner" })
      .onConflictDoNothing()
  }

  console.log(`Seeded org "${acme.name}" (${acme.id}) + sso client "web" + ${allUsers.length} membership(s)`)
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
