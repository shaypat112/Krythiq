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
  {
    href: "https://github.com/shaypat112/Krythiq",
    label: "GitHub",
    external: true,
  },
];

export function SiteFooter() {
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setMinimized(
        window.localStorage.getItem("krythiq-footer-minimized") === "true",
      );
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
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3 md:px-8">
          <span className="text-sm text-muted-foreground">
            © {new Date().getFullYear()} Krythiq
          </span>
          <button
            type="button"
            onClick={() => setFooterMinimized(false)}
            className="inline-flex size-11 items-center md:size-8 justify-center rounded-full border border-white/10 bg-white/[0.04] text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
        className="absolute left-1/2 top-0 inline-flex size-11 -translate-x md:size-8-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-muted-foreground shadow-sm transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Minimize site footer"
        aria-expanded="true"
      >
        <Minus className="h-4 w-4" />
      </button>
      <div className="mx-auto flex max-w-[1232px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-6 md:gap-y-4 md:px-8 md:py-7">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-2 font-semibold md:min-h-0"
        >
          <BrandLogo className="h-7 w-7 rounded-md" />
          Krythiq
        </Link>
        <nav
          className="flex w-full flex-wrap items-center gap-x-4 text-sm text-muted-foreground md:w-auto md:gap-x-5 md:gap-y-2"
          aria-label="Footer"
        >
          {footerLinks.map((link) => (
            <Link
              key={link.label}
              href={link.href}
              target={link.external ? "_blank" : undefined}
              rel={link.external ? "noreferrer" : undefined}
              className="inline-flex min-h-11 items-center transition hover:text-foreground md:min-h-0"
            >
              {link.label}
            </Link>
          ))}
        </nav>
        <SocialButton className="max-w-full max-md:[&_a]:min-h-11 max-md:[&_a]:min-w-11 max-md:[&_button]:min-h-11" />
        <p className="text-sm text-muted-foreground">
          © {new Date().getFullYear()} Krythiq
        </p>
      </div>
    </footer>
  );
}
