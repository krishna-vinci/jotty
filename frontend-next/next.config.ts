import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    const configuredApiBase = process.env.INTERNAL_API_URL || process.env.API_BASE_URL || "http://backend:8000"
    const internalApiBase = configuredApiBase.replace(/\/api\/?$/, "")

    return [
      {
        source: "/api/:path*",
        destination: `${internalApiBase}/:path*`,
      },
    ]
  },
  allowedDevOrigins: ["localhost", "127.0.0.1", "192.168.0.128", "0.0.0.0"],
}

export default nextConfig;
