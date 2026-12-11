"use client";

import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Gauge } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import styles from "../landing.module.css";

const AeroShards = dynamic(() => import("./AeroShards"), { ssr: false });
const preferenceKey = "krythiq:reduce-lag";
const preferenceEvent = "krythiq:motion-change";
const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

let reduceLag = false;

function getReduceLag() {
  try {
    const savedPreference = window.localStorage.getItem(preferenceKey);
    return savedPreference === null ? reduceLag : savedPreference === "true";
  } catch {
    return reduceLag;
  }
}

function subscribe(callback: () => void) {
  const media = window.matchMedia(reducedMotionQuery);
  media.addEventListener("change", callback);
  window.addEventListener(preferenceEvent, callback);
  window.addEventListener("storage", callback);
  return () => {
    media.removeEventListener("change", callback);
    window.removeEventListener(preferenceEvent, callback);
    window.removeEventListener("storage", callback);
  };
}

function getCanAnimate() {
  return "gpu" in navigator && !window.matchMedia(reducedMotionQuery).matches && !getReduceLag();
}

const onServer = () => false;

export function ReduceLagButton() {
  const enabled = useSyncExternalStore(subscribe, getReduceLag, onServer);

  function toggle() {
    reduceLag = !enabled;
    try {
      window.localStorage.setItem(preferenceKey, String(reduceLag));
    } catch {
      // The preference is still available for this session.
    }
    window.dispatchEvent(new Event(preferenceEvent));
  }

  return (
    <Button variant="outline" type="button" className="aria-pressed:bg-secondary" aria-pressed={enabled} onClick={toggle}>
      <Gauge size={16} aria-hidden="true" />
      Reduce Lag
    </Button>
  );
}

export function LandingMotion() {
  const canAnimate = useSyncExternalStore(subscribe, getCanAnimate, onServer);
  const [failed, setFailed] = useState(false);

  if (!canAnimate || failed) return null;

  return (
    <div className={styles.effect} aria-hidden="true">
      <AeroShards
        placement="full"
        count={650}
        dpr={1}
        speed={0.65}
        vignette={0.3}
        style={undefined}
        onError={() => setFailed(true)}
      />
    </div>
  );
}
