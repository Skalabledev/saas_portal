import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emit a self-contained server bundle at .next/standalone, which is the shape
  // deploy/remote-deploy.sh ships to the VPS.
  output: "standalone",
};

export default nextConfig;
