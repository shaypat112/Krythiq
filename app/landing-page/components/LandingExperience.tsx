import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ReportPreview } from "./ReportPreview";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import SpotlightCard from "@/components/react-bits/SpotlightCard";
import { LandingCta, LandingGlass } from "./LandingGlass";
import { TypedHeadline } from "./TypedHeadline";
import { TerminalPreview } from "./TerminalPreview";
import styles from "../landing.module.css";

const useCases = [
  {
    title: "Review a release",
    description: "Find the most serious issues before a release, with links to the affected code.",
    href: "/scan",
    action: "Open scan workspace",
  },
  {
    title: "Get oriented in a new repo",
    description: "Get up to speed on a repository’s languages, dependencies, and structure.",
    href: "/documentation/project-structure",
    action: "Explore repository analysis",
  },
  {
    title: "Summarize scan findings",
    description: "Use an optional summary to decide which findings to fix first.",
    href: "/documentation/ai-detection",
    action: "See AI summaries",
  },
  {
    title: "Debug from the terminal",
    description: "Scan local files or run a command to understand supported stack traces.",
    href: "/documentation/stack-traces",
    action: "See stack trace analysis",
  },
];

const steps = [
  { title: "Choose what to scan", description: "Connect a GitHub repository or upload source files." },
  { title: "Run the checks", description: "Check for security, architecture, and performance issues." },
  { title: "Review the evidence", description: "Open the report and follow each finding back to the code." },
];

export function LandingExperience() {
  return (
    <>
      <main id="main-content" className={styles.main}>
        <section className={styles.hero} aria-labelledby="hero-heading">
          <div className={styles.heroCopy}>
            <TypedHeadline />
            <p className={`${styles.intro} ${styles.desktopOnly}`}>Scan your repository for security issues, architecture problems, and slow code. See which files and lines need attention.</p>
            <p className={`${styles.intro} ${styles.mobileOnly}`}>Scan a repository. See what to fix.</p>
            <div className={styles.actions}>
              <LandingCta href="/scan"><span className={styles.desktopOnly}>Get Started</span><span className={styles.mobileOnly}>Start scanning</span> <ArrowRight size={16} aria-hidden="true" /></LandingCta>
              <a href="#example-report" className={`${styles.textLink} ${styles.desktopOnly}`}>Explore a report</a>
              <Link href="/auth" className={`${styles.textLink} ${styles.mobileOnly}`}>Sign in</Link>
            </div>
          </div>
          <div className={styles.desktopOnly}>
            <ReportPreview />
          </div>
        </section>

        <section id="use-cases" className={`${styles.useCases} ${styles.desktopOnly}`} aria-labelledby="use-cases-heading">
          <h2 id="use-cases-heading">Use cases</h2>
          <div className={styles.caseGrid}>
            {useCases.map(({ title, description, href, action }) => (
              <SpotlightCard
                key={title}
                spotlightColor="rgba(168, 85, 247, 0.14)"
                intensity={1}
                borderGlow={0.35}
                proximity={0}
                flare={false}
                className="flex min-w-0 flex-col border border-white/10 backdrop-blur-xl"
                style={{ backgroundColor: "rgba(255,255,255,0.02)", padding: 0, borderRadius: 16 }}
              >
                <Card className="h-full bg-transparent ring-0">
                  <CardHeader className="flex-1 gap-2">
                    <CardTitle role="heading" aria-level={3}>{title}</CardTitle>
                    <CardDescription>{description}</CardDescription>
                  </CardHeader>
                  <CardFooter className="mx-5 border-white/10 bg-transparent px-0 py-2">
                    <Button asChild variant="ghost" size="sm" className="h-auto max-w-full whitespace-normal px-0 text-left hover:bg-transparent dark:hover:bg-transparent">
                      <Link href={href}>{action} <ArrowRight aria-hidden="true" /></Link>
                    </Button>
                  </CardFooter>
                </Card>
              </SpotlightCard>
            ))}
          </div>
        </section>

        <section id="how-it-works" className={styles.workflow} aria-labelledby="workflow-heading">
          <div>
            <h2 id="workflow-heading">How it works</h2>
            <Link href="/documentation/quickstart" className={styles.textLink}>Read the quickstart <ArrowRight size={15} aria-hidden="true" /></Link>
          </div>
          <ol className={styles.steps}>
            {steps.map(({ title, description }, index) => (
              <li key={title}>
                <span aria-hidden="true">{index + 1}</span>
                <div><h3>{title}</h3><p>{description}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section className={`${styles.cliSection} ${styles.desktopOnly}`} aria-labelledby="cta-heading">
          <LandingGlass>
            <div className={styles.finalCta}>
              <div>
                <h2 id="cta-heading">Review code from your MacBook.</h2>
                <p className={styles.intro}>Install the CLI and scan your project from the terminal.</p>
                <div className={styles.actions}>
                  <LandingCta href="/documentation/installation">Install the CLI <ArrowRight size={16} aria-hidden="true" /></LandingCta>
                  <Button asChild size="lg" variant="ghost" className="border-white/10 bg-white/[0.03] hover:bg-white/[0.08] dark:hover:bg-white/[0.08]">
                    <Link href="/scan">Scan on the web</Link>
                  </Button>
                </div>
              </div>
              <TerminalPreview />
            </div>
          </LandingGlass>
        </section>
      </main>
    </>
  );
}
