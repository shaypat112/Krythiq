import { readRegularFile } from "../utils/read-file.js";
import { parseScanReport, renderReport, exceedsThreshold, SEVERITY_SCORE, type Severity, type ReportFormat } from "../lib/scan-report.js";
import { writeReport } from "../utils/report-file.js";

interface ReportOptions {
  format: ReportFormat;
  minSeverity: Severity;
  ci?: boolean;
  failOn: Severity;
  output?: string;
  overwrite?: boolean;
}

export async function reportCommand(file: string, options: ReportOptions) {
  try {
    const raw = (await readRegularFile(file, 20 * 1024 * 1024)).toString("utf8");
    const report = parseScanReport(JSON.parse(raw));
    const findings = report.findings.filter(f => SEVERITY_SCORE[f.severity] >= SEVERITY_SCORE[options.minSeverity]);
    const output = renderReport(findings, options.format, report.aiSummary, report.coverage);
    if (options.output) await writeReport(options.output, output, options.overwrite);
    process.stdout.write(output);
    // Filters affect the displayed report; CI always evaluates the original evidence.
    if (options.ci && exceedsThreshold(report.findings, options.failOn)) process.exitCode = 1;
  } catch (error) {
    console.error(`Unable to read or write report: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
