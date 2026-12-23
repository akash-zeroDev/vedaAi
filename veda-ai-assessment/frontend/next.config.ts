import type { NextConfig } from "next";

const posthogHost = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
const isEuHost = posthogHost.includes("eu.");
const posthogIngestOrigin = isEuHost ? "https://eu.i.posthog.com" : "https://us.i.posthog.com";
const posthogAssetsOrigin = isEuHost ? "https://eu-assets.i.posthog.com" : "https://us-assets.i.posthog.com";

const nextConfig: NextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  serverExternalPackages: ['pdf-parse'],
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      {
        source: '/ingest/static/:path*',
        destination: `${posthogAssetsOrigin}/static/:path*`,
      },
      {
        source: '/ingest/:path*',
        destination: `${posthogIngestOrigin}/:path*`,
      },
    ];
  },
};

export default nextConfig;
