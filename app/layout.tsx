import "./globals.css";

import AppShell from "./components/AppShell";
import { AmbientBackground } from "./components/AmbientBackground";
import { AMBIENT_STORAGE_KEY } from "./lib/ambient-background";
import { ThemeProvider } from "./components/theme-provider";
import TeamProvider from "./components/TeamProvider";
import { Geist } from "next/font/google";
import { cn } from "./lib/utils";
import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next"
import { SpeedInsights } from "@vercel/speed-insights/next"
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://krythiq.dev";
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#000000",
};
const structuredData = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "Krythiq",
  url: siteUrl,
  logo: `${siteUrl}/krythiq-mark.png`,
  sameAs: ["https://github.com/shaypat112/Krythiq"],
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Krythiq — AI-Powered Code Intelligence & Security Platform",
  description:
    "Enterprise-grade code analysis, security scanning, and repository intelligence. Transform your development workflow with AI-powered insights.",
  icons: {
    icon: [{ url: "/krythiq-tab-icon.png", type: "image/png", sizes: "32x32" }],
    apple: [{ url: "/krythiq-apple-touch.png", type: "image/png", sizes: "180x180" }],
  },
  alternates: { canonical: "/" },
  openGraph: {
    title: "Krythiq — AI-Powered Code Intelligence & Security Platform",
    description:
      "Enterprise-grade code analysis, security scanning, and repository intelligence. Transform your development workflow with AI-powered insights.",
    images: [{ url: "/og.png", width: 1731, height: 909, alt: "Krythiq repository security intelligence" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Krythiq — AI-Powered Code Intelligence & Security Platform",
    description: "Repository security scans, findings, and remediation workflows.",
    images: ["/og.png"],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning className={cn("dark", geist.variable)}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `try{if(JSON.parse(localStorage.getItem(${JSON.stringify(AMBIENT_STORAGE_KEY)}))?.enabled===false)document.documentElement.setAttribute("data-ambient-disabled","")}catch{}` }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }}
        />
      </head>
      <body className="isolate bg-background text-foreground antialiased">
        <AmbientBackground />
        <ThemeProvider>
          <TooltipProvider delayDuration={350} skipDelayDuration={150}>
            <TeamProvider>
              <AppShell>{children}</AppShell>
              {process.env.NODE_ENV === "production" && <Analytics />}
              {process.env.NODE_ENV === "production" && <SpeedInsights />}
            </TeamProvider>
            <Toaster position="bottom-right" richColors closeButton />
          </TooltipProvider>

        </ThemeProvider>
      </body>
    </html>
  );
}
