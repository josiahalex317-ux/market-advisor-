import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MARKET ADVISOR AI",
  description: "Your real-time market analysis companion.",
  applicationName: "MARKET ADVISOR AI",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Market Advisor" },
  manifest: "/manifest.webmanifest"
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#080d18"
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
