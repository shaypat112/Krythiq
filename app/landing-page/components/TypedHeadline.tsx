"use client";

import { useEffect, useState } from "react";
import styles from "../landing.module.css";

const accent = "before you ship.";

export function TypedHeadline() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let length = 0;
    const timer = window.setInterval(() => {
      length = media.matches ? accent.length : length + 1;
      setCount(length);
      if (length >= accent.length) window.clearInterval(timer);
    }, 65);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <h1 id="hero-heading">
      Find what to fix{" "}
      <span className={styles.typedLine}>
        <span className="sr-only">{accent}</span>
        <span className={styles.typeSpace} aria-hidden="true">{accent}</span>
        <span className={styles.typeText} aria-hidden="true">
          {accent.slice(0, count)}
          {count < accent.length && <span className={styles.typeCaret} />}
        </span>
      </span>
    </h1>
  );
}
