import localFont from "next/font/local";
import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./artwork-scene.css";
import "./product-polish.css";
import "./game-room.css";
import "./ryvo-system.css";
import "./loading-screen.css";
import "./select.css";
import "./token-profile.css";
import "./live-product.css";
import "./operations.css";
import "./player-profile.css";
import "./account-editing.css";
import "./premium.css";
import "./wallet.css";
import "./piece-exchange.css";
import "./marketplace.css";
import "./create.css";
import "./landing.css";
import "./hero-carousel.css";
import "./p2p.css";
import "./community.css";
import "./exchange.css";
import "./pwa.css";
import "./pro.css";
import "./universal-3d.css";
import "./taskbar-p2p.css";
import "./link-chip.css";
import "./influencer.css";
import "./tasks.css";
import "./entry-tasks.css";
import "./share-competition.css";
import "./skeleton.css";
import "./motion.css";
import { PwaSetup } from "@/components/pwa-setup";
import { PwaSplash } from "@/components/pwa-splash";
import { SPLASH_BOOT } from "@/lib/pwa-splash-boot";
import { SolanaProvider } from "@/components/solana-provider";
const montserrat=localFont({src:"../public/fonts/Montserrat-Variable.ttf",weight:"100 900",display:"block",preload:true,variable:"--font-ryvo",adjustFontFallback:"Arial"});
export const metadata: Metadata = {
  title: "Ryvo — Turn your art into a competition",
  description: "Turn your artwork into a collectible competition. Bring your community, earn a creator share in USDC, and give players a new challenge.",
  applicationName: "Ryvo",
  appleWebApp: { capable: true, title: "Ryvo", statusBarStyle: "black" },
  icons: { shortcut: "/favicon.ico?v=ryvo-20261207", icon: [{ url: "/favicon.ico?v=ryvo-20261207", sizes: "any", type: "image/x-icon" }, { url: "/icon-192.png", sizes: "192x192", type: "image/png" }], apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }] },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = { themeColor: "#050505", colorScheme: "dark", width: "device-width", initialScale: 1 };
const loaderLogo="/ryvo-logo-mark.png";
export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) { return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{__html:SPLASH_BOOT}}/><link rel="preload" as="image" href={loaderLogo}/></head><body className={`${montserrat.className} ${montserrat.variable}`}><SolanaProvider>{children}</SolanaProvider><PwaSetup/><PwaSplash/></body></html>; }
