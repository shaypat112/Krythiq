import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Check, GitBranch, ListChecks } from "lucide-react";
import styles from "../landing.module.css";

const findings = [
  { level: "High", title: "Potential credential in source", path: "src/lib/client.ts:18", tone: styles.high },
  { level: "Medium", title: "Sequential requests in dashboard", path: "src/app/dashboard/page.tsx:64", tone: styles.medium },
  { level: "Info", title: "Large module with mixed responsibilities", path: "src/lib/billing.ts:1", tone: styles.info },
];

const tabs = [
  { id: "findings", label: "Findings" },
  { id: "evidence", label: "Evidence" },
  { id: "stack", label: "Stack" },
  { id: "summary", label: "AI summary" },
];

export function ReportPreview() {
  return (
    <section id="example-report" className={styles.preview} aria-labelledby="report-heading">
      <Card className="gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 pb-4 font-mono text-xs">
          <span className="inline-flex items-center gap-2"><GitBranch size={15} aria-hidden="true" /> demo-app / main</span>
          <span className="inline-flex items-center gap-2 text-muted-foreground"><Check size={14} aria-hidden="true" /> Scan complete</span>
        </div>
        <CardHeader>
          <h2 id="report-heading" className="text-xl font-semibold tracking-tight">Example scan report</h2>
          <CardDescription>3 findings across 128 files</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="findings">
            <TabsList aria-label="Example report views" className="grid w-full grid-cols-4">
              {tabs.map(({ id, label }) => (
                <TabsTrigger key={id} value={id} className="px-1 text-xs sm:text-sm">
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="findings" className={styles.tabPanel}>
              <ul className={styles.findings}>
                {findings.map(({ level, title, path, tone }) => (
                  <li key={title}>
                    <span className={`${styles.severity} ${tone}`}>{level}</span>
                    <div><strong>{title}</strong><code>{path}</code></div>
                  </li>
                ))}
              </ul>
            </TabsContent>
            <TabsContent value="evidence" className={styles.tabPanel}>
              <div className={styles.detail}>
                <h3>Potential credential in source</h3>
                <code>src/lib/client.ts:18</code>
                <p>A credential appears to be written directly in the source. Store it in a server-side environment variable and rotate it if it was committed.</p>
              </div>
            </TabsContent>
            <TabsContent value="stack" className={styles.tabPanel}>
              <dl className={styles.stack}>
                <div><dt>Language</dt><dd>TypeScript</dd></div>
                <div><dt>Framework</dt><dd>Next.js</dd></div>
                <div><dt>Package manager</dt><dd>npm</dd></div>
              </dl>
            </TabsContent>
            <TabsContent value="summary" className={styles.tabPanel}>
              <Alert role="group">
                <ListChecks aria-hidden="true" />
                <AlertTitle><h3>Suggested priority</h3></AlertTitle>
                <AlertDescription>
                  Review the potential credential first. Then check whether the sequential dashboard requests can run in parallel.
                </AlertDescription>
              </Alert>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </section>
  );
}
