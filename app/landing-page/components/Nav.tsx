import Link from "next/link";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "@/app/components/BrandLogo";
import { ReduceLagButton } from "./LandingMotion";
import styles from "../landing.module.css";

export function Nav() {
  return (
    <>
      <a href="#main-content" className={styles.skipLink}>Skip to content</a>
      <header className={styles.navHeader}>
        <div className={styles.navInner}>
          <Link href="/" className={styles.navBrand}>
            <BrandLogo className="h-7 w-7 rounded-md" priority /> Krythiq
          </Link>
          <nav className={styles.navActions} aria-label="Main navigation">
            <a href="#use-cases" className={styles.navOverview}>Use cases</a>
            <a href="#how-it-works" className={styles.navOverview}>How it works</a>
            <Link href="/documentation">Docs</Link>
            <Button asChild variant="outline" className={styles.navButton}>
              <Link href="/scan">Start a scan</Link>
            </Button>
            <ReduceLagButton />
          </nav>
        </div>
      </header>
    </>
  );
}
