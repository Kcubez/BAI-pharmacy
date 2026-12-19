import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
  async redirects() {
    return [
      { source: "/project-expiries", destination: "/pharmacy", permanent: false },
      { source: "/projects-infra", destination: "/pharmacy", permanent: false },
      { source: "/website-updates", destination: "/pharmacy", permanent: false },
      { source: "/business-reports", destination: "/pharmacy", permanent: false },
      { source: "/demand-sheets", destination: "/pharmacy", permanent: false },
    ];
  },
};

export default nextConfig;
