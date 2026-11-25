import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  devIndicators: false,
  serverExternalPackages: ["pg", "pg-boss", "pino", "unpdf"],
  outputFileTracingIncludes: {
    "/api/attachments": [
      "./src/worker/parse-source.mjs",
      "./node_modules/{unpdf,yauzl,sax,csv-parse}",
      "./node_modules/.pnpm/{unpdf@*,yauzl@*,sax@*,csv-parse@*,pend@*}/**/*",
    ],
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; worker-src 'self' blob:" },
      ],
    }];
  },
};

export default config;
