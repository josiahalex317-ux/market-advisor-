import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MARKET ADVISOR AI",
    short_name: "Market Advisor",
    description: "Real-time market analysis companion",
    start_url: "/",
    display: "standalone",
    background_color: "#080d18",
    theme_color: "#080d18",
    icons: []
  };
}
