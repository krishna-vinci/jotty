import type { NextConfig } from "next";

const allowedDevOrigins = (process.env.DEV_ALLOWED_ORIGINS || "localhost,127.0.0.1,192.168.0.128,0.0.0.0")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean)

const nextConfig: NextConfig = {
  async rewrites() {
    const configuredApiBase = process.env.INTERNAL_API_URL || process.env.API_BASE_URL || "http://backend:8000"
    const internalApiBase = configuredApiBase.replace(/\/api\/?$/, "")

    return [
      {
        source: "/api/external/:path*",
        destination: `${internalApiBase}/api/external/:path*`,
      },
      {
        source: "/api/:path*",
        destination: `${internalApiBase}/:path*`,
      },
    ]
  },
  allowedDevOrigins,
}

export default nextConfig;
