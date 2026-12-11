import Link from "next/link";
import { ArrowRight, Terminal } from "lucide-react";
import { ReportPreview } from "./ReportPreview";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import styles from "../landing.module.css";

const useCases = [
  {
    title: "Review a release",
    description: "Scan before you ship. Start with the highest-priority findings and open the files and lines behind each one.",
    href: "/scan",
    action: "Open scan workspace",
  },
  {
    title: "Get oriented in a new repo",
    description: "See the languages, dependencies, and project structure when you take over a service or join a new team.",
    href: "/documentation/project-structure",
    action: "Explore repository analysis",
  },
  {
    title: "Summarize scan findings",
    description: "Use an optional Mistral summary to review findings and prioritize what to address first.",
    href: "/documentation/ai-detection",
    action: "See AI summaries",
  },
  {
    title: "Debug from the terminal",
    description: "Use the Krythiq CLI for local scans or wrap a command to get an explanation of a recognized stack trace.",
    href: "/documentation/stack-traces",
    action: "See stack trace analysis",
  },
];

const steps = [
  { title: "Choose what to scan", description: "Connect a GitHub repository or upload source files in the scan workspace." },
  { title: "Run the checks", description: "Krythiq checks your source for security, architecture, and performance issues." },
  { title: "Review the evidence", description: "Open the report, work through findings by priority, and follow each finding back to the code." },
];

export function LandingExperience() {
  return (
    <>
      <main id="main-content" className={styles.main}>
        <section className={styles.hero} aria-labelledby="hero-heading">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>Code intelligence &amp; security</p>
            <h1 id="hero-heading">Find what to fix <span>before you ship.</span></h1>
            <p className={styles.intro}>Scan your repository for security, architecture, and performance issues. See what to fix first and where to find it in your code.</p>
            <div className={styles.actions}>
              <Button asChild size="lg">
                <Link href="/scan">Start a scan <ArrowRight aria-hidden="true" /></Link>
              </Button>
              <a href="#example-report" className={styles.textLink}>Explore a report</a>
            </div>
          </div>
          <ReportPreview />
        </section>

        <section id="use-cases" className={styles.useCases} aria-labelledby="use-cases-heading">
          <h2 id="use-cases-heading">Use cases</h2>
          <div className={styles.caseGrid}>
            {useCases.map(({ title, description, href, action }) => (
              <Card key={title}>
                <CardHeader className="flex-1 gap-2">
                  <CardTitle role="heading" aria-level={3}>{title}</CardTitle>
                  <CardDescription>{description}</CardDescription>
                </CardHeader>
                <CardFooter className="p-2 pl-3">
                  <Button asChild variant="ghost" size="sm">
                    <Link href={href}>{action} <ArrowRight aria-hidden="true" /></Link>
                  </Button>
                </CardFooter>
              </Card>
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

        <section className={styles.finalCta} aria-labelledby="cta-heading">
          <div>
            <h2 id="cta-heading">Review code from your MacBook.</h2>
            <p className={styles.intro}>Run a local scan from your terminal, right in your project folder.</p>
            <div className={styles.actions}>
              <Button asChild size="lg">
                <Link href="/documentation/installation">Install the CLI <ArrowRight aria-hidden="true" /></Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link href="/scan">Scan on the web</Link>
              </Button>
            </div>
          </div>
          <div className={styles.laptop}>
            <div className={styles.laptopLid}>
              <Card className={styles.terminal}>
                <div className="flex items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
                  <Terminal size={14} aria-hidden="true" /> Terminal · demo-app
                </div>
                <CardContent className="space-y-3 px-4 py-4 font-mono text-xs leading-relaxed">
                  <p><span className="text-muted-foreground" aria-hidden="true">$ </span><code>npm install -g krythiq@latest</code></p>
                  <p><span className="text-muted-foreground" aria-hidden="true">$ </span><code>krythiq scan .</code></p>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>
      </main>
      <footer className={styles.footer}>
        <Link href="/" className={styles.navBrand}>Krythiq</Link>
        <nav aria-label="Footer navigation">
          <Link href="/documentation">Docs</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </nav>
      </footer>
    </>
  );
}
