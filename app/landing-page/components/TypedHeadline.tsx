import styles from "../landing.module.css";

export function TypedHeadline() {
  return (
    <h1 id="hero-heading">
      See your code <span className={styles.typedLine}>clearly.</span>
    </h1>
  );
}
