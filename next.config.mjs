/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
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

