import type { NextConfig } from "next";
const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  images: {
    // Only creator artwork the operator stored may load: HTTPS on
    // res.cloudinary.com, the default port, no query string, and only the
    // versioned PNG namespace the operator writes. Two shapes are allowed:
    // the legacy nested form
    // (/<cloud>/image/upload/v<version>/bounty-artwork/v1/<draft>/<hash>.png)
    // and the fixed folder-mode flat form returned when Cloudinary prepends
    // the signed folder (/<cloud>/image/upload/v<version>/bounty-artwork/
    // v1-<draft>-<hash>.png). Transforms, other paths and other accounts'
    // content outside that namespace are rejected by Next's remote pattern
    // matcher. The stricter URL shape is validated again in lib/domain.ts
    // before any such URL is used as an image source.
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
        port: "",
        pathname: "/*/image/upload/v[0-9]*/bounty-artwork/v1/*/*.png",
        search: "",
      },
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
        port: "",
        pathname: "/*/image/upload/v[0-9]*/bounty-artwork/v1-*.png",
        search: "",
      },
    ],
  },
};
export default config;
