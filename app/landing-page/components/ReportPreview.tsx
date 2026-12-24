"use client";

import { useState } from "react";
import RubberSegment from "@/components/react-bits/RubberSegment";
import { LandingGlass, LandingGlare } from "./LandingGlass";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Check, GitBranch, ListChecks } from "lucide-react";
import styles from "../landing.module.css";

const findings = [
  {
    level: "High",
    title: "Potential credential in source",
    path: "src/lib/client.ts:18",
    tone: styles.high,
  },
  {
    level: "Medium",
    title: "Sequential requests in dashboard",
    path: "src/app/dashboard/page.tsx:64",
    tone: styles.medium,
  },
  {
    level: "Info",
    title: "Large module with mixed responsibilities",
    path: "src/lib/billing.ts:1",
    tone: styles.info,
  },
];

const tabs = [
  { value: "findings", label: "Findings" },
  { value: "evidence", label: "Evidence" },
  { value: "stack", label: "Stack" },
  { value: "summary", label: "AI summary" },
];

export function ReportPreview() {
  const [activeTab, setActiveTab] = useState("findings");

  const panelProps = (value: string) => ({
    id: `report-panel-${value}`,
    role: "tabpanel",
    "aria-labelledby": `report-tab-${value}`,
    hidden: activeTab !== value,
    inert: activeTab !== value,
    "aria-hidden": activeTab !== value,
    tabIndex: activeTab === value ? 0 : -1,
    className: styles.tabPanel,
  });

  return (
    <section
      id="example-report"
      className={styles.preview}
      aria-labelledby="report-heading"
    >
      <LandingGlass>
        <LandingGlare>
          <Card className="w-full gap-4 bg-transparent ring-0">
            <div
              className={`${styles.reportMeta} flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 pb-4 font-mono text-xs`}
            >
              <span className="inline-flex items-center gap-2">
                <GitBranch size={15} aria-hidden="true" /> demo-app / main
              </span>
              <span className="inline-flex items-center gap-2 text-muted-foreground">
                <Check size={14} aria-hidden="true" /> Scan complete
              </span>
            </div>
            <CardHeader>
              <h2
                id="report-heading"
                className="text-xl font-semibold tracking-tight"
              >
                Example scan report
              </h2>
              <CardDescription>3 findings across 128 files</CardDescription>
            </CardHeader>
            <CardContent>
              <div className={styles.reportTabScroll}>
                <RubberSegment
                  items={tabs}
                  value={activeTab}
                  onChange={setActiveTab}
                  aria-label="Example report views"
                  tabIdPrefix="report"
                  trackColor="rgba(255,255,255,0.04)"
                  thumbColor="rgba(255,255,255,0.14)"
                  textColor="#d3cbdc"
                  activeTextColor="#ffffff"
                  radius={11}
                  size="md"
                  stretch={85}
                  squash={2}
                  className={styles.reportTabs}
                />
              </div>
              <div className={styles.reportPanels}>
                <div {...panelProps("findings")}>
                  <ul className={styles.findings}>
                    {findings.map(({ level, title, path, tone }) => (
                      <li key={title}>
                        <span className={`${styles.severity} ${tone}`}>
                          {level}
                        </span>
                        <div>
                          <strong>{title}</strong>
                          <code>{path}</code>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
                <div {...panelProps("evidence")}>
                  <div className={styles.detail}>
                    <h3>Potential credential in source</h3>
                    <code>src/lib/client.ts:18</code>
                    <p>
                      A credential appears to be written directly in the source.
                      Store it in a server-side environment variable and rotate
                      it if it was committed.
                    </p>
                  </div>
                </div>
                <div {...panelProps("stack")}>
                  <dl className={styles.stack}>
                    <div>
                      <dt>Language</dt>
                      <dd>TypeScript</dd>
                    </div>
                    <div>
                      <dt>Framework</dt>
                      <dd>Next.js</dd>
                    </div>
                    <div>
                      <dt>Package manager</dt>
                      <dd>npm</dd>
                    </div>
                  </dl>
                </div>
                <div {...panelProps("summary")}>
                  <Alert
                    role="group"
                    className="border-white/10 bg-white/[0.04]"
                  >
                    <ListChecks aria-hidden="true" />
                    <AlertTitle>
                      <h3>Suggested priority</h3>
                    </AlertTitle>
                    <AlertDescription>
                      Review the potential credential first. Then check whether
                      the sequential dashboard requests can run in parallel.
                    </AlertDescription>
                  </Alert>
                </div>
              </div>
            </CardContent>
          </Card>
        </LandingGlare>
      </LandingGlass>
    </section>
  );
}
