import { formatReportStatusLabel } from "@/lib/reports/catalog";

/** Keep report links and saved details available when editing rights are absent or unverified. */
export function ReportReadOnlyDetails({ report, permissionsUnavailable = false }: {
  report: { title: string; summary: string | null; status: string };
  permissionsUnavailable?: boolean;
}) {
  return (
    <article className="module-section-surface" aria-label="Read-only report details">
      <h2 className="module-section-title">Report details</h2>
      {permissionsUnavailable
        ? <p role="alert">Editing permissions could not be verified. Reload this page to try again.</p>
        : <p>This report is read-only for your account.</p>}
      <dl className="mt-4 space-y-3">
        <div id="detail-title"><dt>Title</dt><dd>{report.title}</dd></div>
        <div id="detail-summary"><dt>Summary</dt><dd>{report.summary || "No summary recorded."}</dd></div>
        <div id="detail-status"><dt>Status</dt><dd>{formatReportStatusLabel(report.status)}</dd></div>
      </dl>
      <p className="mt-4 text-sm text-muted-foreground">Review the saved packet and source evidence below. A workspace member with report editing access can save changes and generate a new packet.</p>
    </article>
  );
}
