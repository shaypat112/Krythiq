"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { LandingCta } from "./LandingGlass";
import { BrandLogo } from "@/app/components/BrandLogo";
import styles from "../landing.module.css";

function subscribeToScroll(callback: () => void) {
  window.addEventListener("scroll", callback, { passive: true });
  return () => window.removeEventListener("scroll", callback);
}

export function Nav() {
  const scrolled = useSyncExternalStore(subscribeToScroll, () => window.scrollY > 8, () => false);
  return (
    <>
      <a href="#main-content" className={styles.skipLink}>Skip to content</a>
      <header className={styles.navHeader} data-scrolled={scrolled}>
        <div className={styles.navInner}>
          <Link href="/" className={styles.navBrand}>
            <BrandLogo className="h-7 w-7 rounded-md" priority /> Krythiq
          </Link>
          <nav className={styles.navActions} aria-label="Main navigation">
            <Link href="/documentation">Docs</Link>
            <LandingCta href="/scan"><span className={styles.desktopOnly}>Get Started</span><span className={styles.mobileOnly}>Start</span></LandingCta>
          </nav>
        </div>
      </header>
    </>
  );
}
