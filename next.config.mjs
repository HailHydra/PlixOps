/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Extra dev origins (e.g. LAN IPs) come from ALLOWED_DEV_ORIGINS="10.0.0.5,host.example".
  allowedDevOrigins: (process.env.ALLOWED_DEV_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  // OAuth callbacks contain a short-lived authorization code in the query
  // string. Prevent Next's development request logger from printing it.
  logging: {
    incomingRequests: {
      ignore: [/\/api\/integrations\/google-drive\/callback/],
    },
  },
  experimental: {
    agentUpgrade: "security",
  },
};

export default nextConfig;

