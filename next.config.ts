import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
