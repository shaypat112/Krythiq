import type { Metadata } from "next";
import { LandingMotion } from "./components/LandingMotion";
import { Nav } from "./components/Nav";
import { LandingExperience } from "./components/LandingExperience";
import { SiteFooter } from "@/app/components/SiteFooter";
import Noise from "@/components/react-bits/Noise";
import styles from "./landing.module.css";

export const metadata: Metadata = {
  title: "Krythiq — Find what to fix before you ship",
  description:
    "Scan your repository for security, architecture, and performance issues. Get prioritized findings linked to your code.",
};

export default function LandingPage() {
  return (
    <div className={styles.page}>
      <LandingMotion />
      <Noise fixed opacity={0.04} blendMode="overlay" fps={8} contrast={0.5} zIndex={8} style={{ mixBlendMode: "overlay" }} />
      <Nav />
      <LandingExperience />
      <SiteFooter />
    </div>
  );
}
