import styles from "../landing.module.css";

export function TypedHeadline() {
  return (
    <h1 id="hero-heading">
      Find what to fix{" "}
      <span className={styles.typedLine}>before you ship.</span>
    </h1>
  );
}
