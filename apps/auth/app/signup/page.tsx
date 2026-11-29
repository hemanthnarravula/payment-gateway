import { AuthForm } from "@/components/auth-form"

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const sso = {
    clientId:
      typeof params.client_id === "string" ? params.client_id : undefined,
    redirectUri:
      typeof params.redirect_uri === "string" ? params.redirect_uri : undefined,
    state: typeof params.state === "string" ? params.state : undefined,
  }

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <AuthForm mode="signup" sso={sso} />
    </main>
  )
}
