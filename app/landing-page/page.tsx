import type { Metadata } from "next";
import { Nav } from "./components/Nav";
import { LandingExperience } from "./components/LandingExperience";
import { SiteFooter } from "@/app/components/SiteFooter";
import styles from "./landing.module.css";

export const metadata: Metadata = {
  title: "Krythiq — Find what to fix before you ship",
  description:
    "Scan your repository for security, architecture, and performance issues. Get prioritized findings linked to your code.",
};

export default function LandingPage() {
  return (
    <div className={styles.page}>
      <Nav />
      <LandingExperience />
      <SiteFooter />
    </div>
  );
}
