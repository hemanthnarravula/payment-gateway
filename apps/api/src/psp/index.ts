import { and, desc, eq } from "drizzle-orm"

import { db } from "../db"
import { pspConnections, type PspConnection } from "../db/schema"
import { decryptCredentials } from "../lib/crypto"

/**
 * The org's active PSP connection: the default one, else the newest.
 * Credentials come back decrypted (they are needed to call the PSP).
 */
export async function getActivePspConnection(
  orgId: string | null,
): Promise<(PspConnection & { credentials: Record<string, unknown> }) | null> {
  const row = await findConnection(orgId, undefined)
  if (!row) return null
  return { ...row, credentials: decryptCredentials(row.credentials) }
}

/** A specific provider's connection for the org (default first), decrypted. */
export async function getPspConnection(
  orgId: string | null,
  provider: "cybersource" | "adyen",
): Promise<(PspConnection & { credentials: Record<string, unknown> }) | null> {
  const row = await findConnection(orgId, provider)
  if (!row) return null
  return { ...row, credentials: decryptCredentials(row.credentials) }
}

async function findConnection(orgId: string | null, provider?: "cybersource" | "adyen") {
  if (!orgId) return null
  const base = provider
    ? and(eq(pspConnections.orgId, orgId), eq(pspConnections.provider, provider))
    : eq(pspConnections.orgId, orgId)
  const [def] = await db
    .select()
    .from(pspConnections)
    .where(and(base, eq(pspConnections.isDefault, true)))
    .limit(1)
  const row =
    def ??
    (await db
      .select()
      .from(pspConnections)
      .where(base)
      .orderBy(desc(pspConnections.createdAt))
      .limit(1))[0] ??
    null
  return row
}
