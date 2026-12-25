import type { NextConfig } from "next";

const config: NextConfig = {
  // These load their own binary/font files at runtime, so they must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pdfkit", "pg"],
  poweredByHeader: false,
  // Largest certificate, in MB. Vercel refuses request bodies over 4.5 MB.
  env: { UPLOAD_MB: process.env.VERCEL ? "4" : "10" },
  // The address the current live site uses for sign-up.
  async redirects() { return [{ source: "/register", destination: "/signup", permanent: false }]; },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};
export default config;
