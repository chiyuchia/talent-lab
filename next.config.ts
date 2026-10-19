import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["pdf-parse", "@napi-rs/canvas"],
  // Runtime data and local credentials must never be copied into deployment artifacts.
  outputFileTracingExcludes: {
    "/*": ["./backend/**/*", "./frontend/**/*", "./data/**/*", "./.env*", "./**/.env*",
      "./tests/**/*", "./mock/**/*", "./artifacts/**/*", "./.git/**/*",
      "./**/.dev.vars*", "./**/.wrangler/**/*"],
  },
  outputFileTracingIncludes: {
    "/api/*": ["node_modules/pdf-parse/dist/**/*", "node_modules/pdf-parse/package.json",
      "node_modules/pdfjs-dist/{package.json,legacy/build/*,cmaps/**/*,standard_fonts/**/*,wasm/**/*}",
      "node_modules/@napi-rs/canvas*/**/*"],
  },
  poweredByHeader: false,
  agentRules: false,
};

export default nextConfig;
