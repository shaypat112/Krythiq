import Link from "next/link";
import { BrandLogo } from "@/app/components/BrandLogo";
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
            <a href="#how-it-works" className={styles.navOverview}>How it works</a>
            <Link href="/documentation">Docs</Link>
            <Link href="/scan" className={styles.navButton}>Start a scan</Link>
          </nav>
        </div>
      </header>
    </>
  );
}
