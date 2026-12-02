import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// In development, Next.js only serves its scripts to pages opened via
// localhost. Opening the app through this machine's network address
// (e.g. http://192.168.1.170:3000, or from a phone on the same Wi-Fi) would
// otherwise leave the page stuck before it becomes interactive.
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === "IPv4" && !i.internal)
  .map((i) => i!.address);

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  allowedDevOrigins: lanAddresses,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
