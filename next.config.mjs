/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: ["10.10.1.105", "10.10.*.*", "*.trycloudflare.com", "localhost", "127.0.0.1"],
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

