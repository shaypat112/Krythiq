"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Minus, Plus } from "lucide-react";

import { BrandLogo } from "./BrandLogo";
import { SocialButton } from "./SocialButton";

const footerLinks = [
  { href: "/documentation", label: "Docs" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "https://github.com/shaypat112/Krythiq", label: "GitHub", external: true },
];

export function SiteFooter() {
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setMinimized(window.localStorage.getItem("krythiq-footer-minimized") === "true");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const setFooterMinimized = (value: boolean) => {
    setMinimized(value);
    window.localStorage.setItem("krythiq-footer-minimized", String(value));
  };

  if (minimized) {
    return (
      <footer className="border-t border-white/[0.08] bg-transparent">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-5 py-3 sm:px-8">
          <span className="text-sm text-muted-foreground">© {new Date().getFullYear()} Krythiq</span>
          <button
            type="button"
            onClick={() => setFooterMinimized(false)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Expand site footer"
            aria-expanded="false"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </footer>
    );
  }

  return (
    <footer className="relative border-t border-white/[0.08] bg-transparent">
      <button
        type="button"
        onClick={() => setFooterMinimized(true)}
        className="absolute left-1/2 top-0 inline-flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-muted-foreground shadow-sm transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Minimize site footer"
        aria-expanded="true"
      >
        <Minus className="h-4 w-4" />
      </button>
      <div className="mx-auto flex max-w-[1232px] flex-wrap items-center justify-between gap-x-6 gap-y-4 px-5 py-7 sm:px-8">
        <Link href="/" className="inline-flex items-center gap-2 font-semibold"><BrandLogo className="h-7 w-7 rounded-md" />Krythiq</Link>
        <nav className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground" aria-label="Footer">
          {footerLinks.map((link) => <Link key={link.label} href={link.href} target={link.external ? "_blank" : undefined} rel={link.external ? "noreferrer" : undefined} className="transition hover:text-foreground">{link.label}</Link>)}
        </nav>
        <SocialButton />
        <p className="text-sm text-muted-foreground">© {new Date().getFullYear()} Krythiq</p>
      </div>
    </footer>
  );
}
