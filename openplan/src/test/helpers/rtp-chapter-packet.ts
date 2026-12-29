import { buildRtpPacketPlanRecord } from "@/lib/reports/rtp-packet-plan";
import type { Db } from "./fake-my-work-tables";

/** A generated chapter packet for page tests. Its saved chapters can precede the current ones. */
export function chapterPacket(db: Db, report: Record<string, unknown>, chapters: Db[string] = [], campaigns: Db[string] = []) {
  const cycle = db.rtp_cycles.find((c) => c.id === report.rtp_cycle_id)!;
  db.workspaces ??= [{ id: cycle.workspace_id, time_zone: "UTC" }];
  const enabledSectionKeys = ["chapter_digest"];
  (db.report_sections ??= []).push({ report_id: report.id, id: "digest-" + report.id, section_key: "chapter_digest", enabled: true, sort_order: 1 });
  return { enabledSectionKeys, planRecord: buildRtpPacketPlanRecord({
    cycle: cycle as never, chapters: chapters as never, campaigns: campaigns as never, priorityCriteria: [],
    linkedProjects: (db.project_rtp_cycle_links ?? []).filter((p) => p.rtp_cycle_id === cycle.id) as never,
    options: { documentTitle: report.title as string, sectionKeys: enabledSectionKeys },
  }) };
}
