import type { NextConfig } from "next"

const apiUrl = process.env.API_URL ?? "http://localhost:3001"

// Security headers (CSP tuned for Next.js dev+prod; checkout may be framed by merchants later — SAMEORIGIN here)
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      // Flex Microform loads its client library from Cybersource and posts tokens to the PSP
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://testflex.cybersource.com https://flex.cybersource.com",
      "style-src 'self' 'unsafe-inline' https://testflex.cybersource.com https://flex.cybersource.com",
      "img-src 'self' data: blob: https://testflex.cybersource.com https://flex.cybersource.com",
      "font-src 'self' data:",
      "connect-src 'self' https://testflex.cybersource.com https://flex.cybersource.com https://apitest.cybersource.com https://api.cybersource.com",
      "frame-src 'self' https://testflex.cybersource.com https://flex.cybersource.com",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
  ...(process.env.NODE_ENV === "production"
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains",
        },
      ]
    : []),
]

const nextConfig: NextConfig = {
  transpilePackages: ["@workspace/ui"],
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiUrl}/api/:path*`,
      },
    ]
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }]
  },
}

export default nextConfig
