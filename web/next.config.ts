import type { NextConfig } from "next";

// Creator artwork lives in Supabase Storage; let Next resize it for each screen.
const supabaseHost = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname || "*.supabase.co"; } catch { return "*.supabase.co"; }
})();

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  images: {
    remotePatterns: [{ protocol: "https", hostname: supabaseHost, pathname: "/storage/v1/object/public/competition-art/**" }],
  },
  // An Influencer 20 creator's special link: /i/<username> signs people up with their referral code.
  async redirects() {
    return [
      { source: "/i/:username", destination: "/onboarding?ref=:username", permanent: false },
      // A player's competition link: /j/<username>/<competition> opens the competition with their referral code.
      { source: "/j/:username/:id", destination: "/collection/:id?ref=:username", permanent: false },
      // Retired credit trading: old merchant and admin links go to the USDC desk and merchant review.
      { source: "/merchant/:section(orders|stock|offer)", destination: "/merchant/crypto", permanent: false },
      { source: "/admin/:section(orders|stock|settings)", destination: "/admin/merchants", permanent: false },
    ];
  },
  partialPrefetching: true,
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
