import { NextResponse, type NextRequest } from "next/server";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";

/**
 * Every endpoint a registered Planner Agent action writes to. The proxy refuses
 * an agent request to any other write endpoint, so a new route is a person's
 * route until an action is registered for it. A test keeps this list equal to
 * the action registry, which only runs in the browser.
 */
export const AGENT_WRITE_ROUTES = [
  "POST /api/reports",
  "POST /api/reports/*/generate",
  "POST /api/funding-opportunities",
  "PATCH /api/funding-opportunities/*",
  "PATCH /api/projects/*/funding-profile",
  "POST /api/projects/*/records",
  "PATCH /api/invoicing/invoices/*",
  "POST /api/stage-gates/decisions",
  "POST /api/models/*/runs/*/launch",
  "POST /api/gtfs/feeds/*/refresh",
  "POST /api/engagement/campaigns/*/survey/questions",
  "POST /api/rtp-cycles/*/horizon-bands/from-cycle-horizon",
];

const READ_METHODS = ["GET", "HEAD", "OPTIONS"];
const PATTERNS = AGENT_WRITE_ROUTES.map((route) => new RegExp(`^${route.replaceAll("*", "[^/]+")}$`));

export function refuseUnregisteredAgentWrite(request: NextRequest): NextResponse | null {
  if (READ_METHODS.includes(request.method) || readAssistantExecutionSource(request) === "manual") return null;
  const target = `${request.method} ${request.nextUrl.pathname}`;
  if (PATTERNS.some((pattern) => pattern.test(target))) return null;
  return NextResponse.json(
    { error: "This is not a registered Planner Agent action. A person must do it in OpenPlan." },
    { status: 403 }
  );
}
