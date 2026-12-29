import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@dark-horse-safety/ui",
    "@dark-horse-safety/theme",
    "@dark-horse-safety/types",
    "@dark-horse-safety/api-client",
  ],
  // Both pages are now part of the CRM dashboard; their ?rep=, ?from= and ?to= carry over.
  redirects: () => Promise.resolve(["/crm/rep-dashboard", "/crm/sales-summary"].map((source) => ({ source, destination: "/crm", permanent: false }))),
};

export default nextConfig;
