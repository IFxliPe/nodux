import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/lib/securityHeaders";

const nextConfig: NextConfig = {
  images: {
    // AVIF first, WebP fallback. 1280 and 1920 are the landing photo widths.
    formats: ["image/avif", "image/webp"],
    deviceSizes: [640, 750, 828, 1080, 1280, 1920, 2048, 3840],
  },
  // Do not advertise the framework in every answer.
  poweredByHeader: false,
  async headers() {
    const headers = buildSecurityHeaders(
      process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000",
      process.env.NODE_ENV === "development",
    );
    return [{ source: "/:path*", headers }];
  },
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
