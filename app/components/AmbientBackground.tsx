"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore, type CSSProperties } from "react";
import Noise from "@/components/react-bits/Noise";
import { useAmbientPreferences } from "./ambient-preferences";

const AeroShards = dynamic(() => import("@/components/react-bits/AeroShards"), { ssr: false });
const reducedMotionQuery = "(prefers-reduced-motion: reduce)";
const legacyReduceLagKey = "krythiq:reduce-lag";

const densities = {
  landing: { count: 650, speed: 0.65 },
  auth: { count: 340, speed: 0.4 },
  docs: { count: 180, speed: 0.23 },
  workspace: { count: 150, speed: 0.18 },
} as const;

type Density = keyof typeof densities;

function getDensity(pathname: string | null): Density {
  if (pathname === "/" || pathname?.startsWith("/landing-page")) return "landing";
  if (pathname?.startsWith("/auth")) return "auth";
  if (pathname?.startsWith("/documentation")) return "docs";
  return "workspace";
}

function subscribeMotion(callback: () => void) {
  const media = window.matchMedia(reducedMotionQuery);
  media.addEventListener("change", callback);
  window.addEventListener("storage", callback);
  return () => {
    media.removeEventListener("change", callback);
    window.removeEventListener("storage", callback);
  };
}

function canAnimateShards() {
  if (!("gpu" in navigator) || window.matchMedia(reducedMotionQuery).matches) return false;
  try {
    return window.localStorage.getItem(legacyReduceLagKey) !== "true";
  } catch {
    return true;
  }
}

function ShardLayers({ density, animate }: { density: Density; animate: boolean }) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const { count, speed } = densities[density];
  const interactive = density === "landing";

  return (
    <>
      <div className="ambient-shard-fallback" data-ready={animate && ready && !failed}>
        <span /><span /><span /><span /><span /><span />
      </div>
      {animate && !failed && (
        <div className="ambient-shard-animation">
          <AeroShards
            placement="full"
            count={count}
            dpr={1}
            speed={speed}
            vignette={0.3}
            mouseInteraction={interactive}
            pulseOnClick={interactive}
            holdToGather={interactive}
            parallax={interactive ? 0.5 : 0}
            style={undefined}
            onReady={() => setReady(true)}
            onError={() => setFailed(true)}
          />
        </div>
      )}
    </>
  );
}

export function AmbientBackground() {
  const pathname = usePathname();
  const { enabled, sharpness } = useAmbientPreferences();
  const animate = useSyncExternalStore(subscribeMotion, canAnimateShards, () => false);
  const density = getDensity(pathname);

  if (!enabled) return null;

  return (
    <div
      aria-hidden="true"
      className="ambient-background pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      data-density={density}
      style={{ "--ambient-blur": `${(100 - sharpness) * 0.12}px` } as CSSProperties}
    >
      <div className="ambient-shards">
        <ShardLayers key={animate ? "animated" : "static"} density={density} animate={animate} />
      </div>
      <Noise fixed opacity={0.04} blendMode="overlay" fps={8} contrast={0.5} zIndex={2} style={{ mixBlendMode: "overlay" }} />
    </div>
  );
}
