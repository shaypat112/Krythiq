import type { ReactNode } from "react";
import SpecularButton from "@/components/react-bits/SpecularButton";
import GlassSurface from "@/components/react-bits/GlassSurface";
import GlareHover from "@/components/react-bits/GlareHover";
import styles from "../landing.module.css";

export function LandingCta({ href, children }: { href: string; children: ReactNode }) {
  return (
    <SpecularButton
      href={href}
      size="sm"
      radius={10}
      tint="#d7c6f4"
      tintOpacity={0.07}
      blur={12}
      lineColor="#f7edff"
      baseColor="#887998"
      idleIntensity={0.32}
      intensity={0.8}
      thickness={1}
      glow={0.55}
      proximity={100}
      className={styles.specularCta}
    >
      {children}
    </SpecularButton>
  );
}

export function LandingGlass({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <GlassSurface
      width="100%"
      height="auto"
      borderRadius={20}
      borderWidth={0.045}
      brightness={50}
      opacity={0.96}
      blur={8}
      displace={0.6}
      backgroundOpacity={0.025}
      saturation={1.12}
      distortionScale={-28}
      redOffset={0}
      greenOffset={2}
      blueOffset={4}
      renderer="svg"
      className={`${styles.glassPanel} ${className ?? ""}`}
      contentClassName="p-0"
    >
      {children}
    </GlassSurface>
  );
}

export function LandingGlare({ children, radius = "20px" }: { children: ReactNode; radius?: string }) {
  return (
    <GlareHover
      width="100%"
      background="transparent"
      borderRadius={radius}
      glareColor="#e6d6ff"
      glareOpacity={0.11}
      glareAngle={-45}
      glareSize={36}
      transitionDuration={850}
      variant="sheen"
      className="min-w-0 border-0"
    >
      {children}
    </GlareHover>
  );
}
