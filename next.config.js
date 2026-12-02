/** @type {import('next').NextConfig} */
const securityHeaders = [
  // HTTPS only, for two years.
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains',
  },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // No other site may frame Pulse, so it can't be overlaid to trick clicks.
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  // The feedback page needs the microphone; nothing else does.
  {
    key: 'Permissions-Policy',
    value: 'microphone=(self), camera=(), geolocation=(), payment=()',
  },
]

const nextConfig = {
  // The widget's embed page sets its own headers in proxy.ts, because which
  // sites may frame it depends on the account.
  headers: async () => [
    { source: '/((?!embed/).*)', headers: securityHeaders },
  ],
  // Outside sites link to /contact; the support address is on /about.
  redirects: async () => [
    { source: '/contact', destination: '/about', permanent: true },
    // Insights used to live at /dashboard?tab=insights; sent digests link there.
    {
      source: '/dashboard',
      has: [{ type: 'query', key: 'tab', value: 'insights' }],
      destination: '/dashboard/insights',
      permanent: false,
    },
  ],
  experimental: {
    // Keep a visited dashboard tab for a minute, so switching back to it is
    // instant instead of reloading behind a skeleton. Forms that change what
    // the dashboard shows call router.refresh(), which clears this cache.
    // Fully prefetched pages, such as a hovered dashboard tab, are kept for 30
    // seconds instead of 5 minutes. This applies to every page.
    staleTimes: { dynamic: 60, static: 30 },
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
}

export default nextConfig
