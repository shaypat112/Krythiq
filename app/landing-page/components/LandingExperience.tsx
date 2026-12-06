import Link from "next/link";
import {
  ArrowRight, Check, ChevronRight, FileCode2, FolderGit2,
  GitBranch, Layers3, ShieldCheck,
} from "lucide-react";
import styles from "../landing.module.css";

const findings = [
  { level: "High", title: "Missing authorization check", path: "app/api/admin/route.ts:42", tone: styles.high },
  { level: "Medium", title: "Sequential requests in dashboard", path: "app/dashboard/page.tsx:118", tone: styles.medium },
  { level: "Info", title: "Dependency update available", path: "package.json:24", tone: styles.info },
];

const features = [
  { icon: ShieldCheck, title: "Spot what matters", description: "Review security, architecture, and performance findings in one prioritized report." },
  { icon: GitBranch, title: "Go straight to the source", description: "See the file, line, and context behind each finding so you can decide what to fix." },
  { icon: Layers3, title: "Scan the code you have", description: "Connect a GitHub repository or upload source files to run a scan." },
];

const steps = [
  { title: "Connect or upload", description: "Choose a GitHub repository or add your source files." },
  { title: "Run a scan", description: "Check the code for security, architecture, and performance issues." },
  { title: "Review your findings", description: "Open the highest-priority findings and inspect their source locations." },
];

export function LandingExperience() {
  return (
    <main id="main-content" className={styles.main}>
      <section className={styles.hero} aria-labelledby="hero-heading">
        <h1 id="hero-heading">Find what to fix<br /><span>before you ship.</span></h1>
        <p>Scan your code for security, architecture, and performance issues. Get a prioritized report that points to the exact file and line.</p>
        <div className={styles.actions}>
          <Link href="/scan" className={styles.primaryButton}>Scan a repository <ArrowRight size={17} aria-hidden="true" /></Link>
          <a href="#example-report" className={styles.textLink}>View an example report <ChevronRight size={17} aria-hidden="true" /></a>
        </div>
      </section>

      <section id="example-report" className={styles.productSection} aria-labelledby="report-heading">
        <div className={styles.productWindow}>
          <div className={styles.windowBar}>
            <span><FolderGit2 size={16} aria-hidden="true" /> demo-app</span>
            <span className={styles.status}><Check size={14} aria-hidden="true" /> Scan complete</span>
          </div>
          <div className={styles.workspace}>
            <div className={styles.sidebar}>
              <span className={styles.sidebarHeading}>Repository files</span>
              <ul className={styles.fileTree}>
                {findings.map(({ path }) => {
                  const file = path.split(":")[0];
                  return <li key={file}><FileCode2 size={14} aria-hidden="true" /> {file}</li>;
                })}
              </ul>
            </div>
            <div className={styles.report}>
              <h2 id="report-heading">Example scan report</h2>
              <dl className={styles.stats}>
                <div><dt>Findings</dt><dd>3</dd></div>
                <div><dt>High priority</dt><dd>1</dd></div>
                <div><dt>Source linked</dt><dd>3</dd></div>
              </dl>
              <ul className={styles.findings}>
                {findings.map(({ level, title, path, tone }) => (
                  <li key={title}>
                    <span className={`${styles.severity} ${tone}`}>{level}</span>
                    <div><strong>{title}</strong><code>{path}</code></div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section id="why-krythiq" className={styles.featureSection} aria-labelledby="feature-heading">
        <h2 id="feature-heading">From code to context.</h2>
        <div className={styles.featureGrid}>
          {features.map(({ icon: Icon, title, description }) => (
            <article className={styles.featureCard} key={title}>
              <Icon size={28} strokeWidth={1.65} aria-hidden="true" />
              <h3>{title}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="how-it-works" className={styles.workflowSection} aria-labelledby="workflow-heading">
        <div>
          <h2 id="workflow-heading">How it works.</h2>
          <Link href="/documentation/quickstart" className={styles.textLink}>Read the quickstart <ChevronRight size={17} aria-hidden="true" /></Link>
        </div>
        <ol className={styles.workflowList}>
          {steps.map(({ title, description }, index) => (
            <li key={title}>
              <span aria-hidden="true">{index + 1}</span>
              <div><h3>{title}</h3><p>{description}</p></div>
            </li>
          ))}
        </ol>
      </section>

      <section className={styles.finalCta} aria-labelledby="cta-heading">
        <h2 id="cta-heading">Ready to review your code?</h2>
        <Link href="/scan" className={styles.primaryButton}>Scan a repository <ArrowRight size={17} aria-hidden="true" /></Link>
      </section>
    </main>
  );
}
