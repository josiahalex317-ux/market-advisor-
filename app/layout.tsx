import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "MARKET ADVISOR AI",
  description: "Your AI-powered market intelligence partner"
};

export default function RootLayout({
  children,
}: Readonly<{children: React.ReactNode}>) {
  return (
    <html lang="en">
      <body style={{margin:0}}>{children}</body>
    </html>
  );
}
