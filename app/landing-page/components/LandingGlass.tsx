import type { ReactNode } from "react";
import Link from "next/link";
import styles from "../landing.module.css";

export function LandingCta({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className={styles.specularCta}>
      {children}
    </Link>
  );
}

export function LandingGlass({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={`${styles.glassPanel} ${className ?? ""}`}>
      {children}
    </div>
  );
}

export function LandingGlare({ children }: { children: ReactNode }) {
  return <div className="min-w-0">{children}</div>;
}
