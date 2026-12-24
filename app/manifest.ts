import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Krythiq",
    short_name: "Krythiq",
    description: "Repository security scans, findings, and remediation workflows.",
    start_url: "/",
    display: "standalone",
    background_color: "#11151a",
    theme_color: "#11151a",
    icons: [
      {
        src: "/krythiq-mark-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/krythiq-mark.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
