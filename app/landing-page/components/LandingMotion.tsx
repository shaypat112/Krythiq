"use client";

import dynamic from "next/dynamic";
import { useState, useSyncExternalStore } from "react";
import styles from "../landing.module.css";

const AeroShards = dynamic(() => import("./AeroShards"), { ssr: false });
const preferenceKey = "krythiq:reduce-lag";
const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

function getReduceLag() {
  try {
    const savedPreference = window.localStorage.getItem(preferenceKey);
    return savedPreference === "true";
  } catch {
    return false;
  }
}

function subscribe(callback: () => void) {
  const media = window.matchMedia(reducedMotionQuery);
  media.addEventListener("change", callback);
  window.addEventListener("storage", callback);
  return () => {
    media.removeEventListener("change", callback);
    window.removeEventListener("storage", callback);
  };
}

function getCanAnimate() {
  return "gpu" in navigator && !window.matchMedia(reducedMotionQuery).matches && !getReduceLag();
}

const onServer = () => false;

export function LandingMotion() {
  const canAnimate = useSyncExternalStore(subscribe, getCanAnimate, onServer);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  return (
    <>
      <div className={styles.shardFallback} data-ready={canAnimate && ready && !failed} aria-hidden="true">
        <span /><span /><span /><span /><span /><span />
      </div>
      {canAnimate && !failed && (
        <div className={styles.effect} aria-hidden="true">
          <AeroShards
            placement="full"
            count={650}
            dpr={1}
            speed={0.65}
            vignette={0.3}
            style={undefined}
            onReady={() => setReady(true)}
            onError={() => setFailed(true)}
          />
        </div>
      )}
    </>
  );
}
