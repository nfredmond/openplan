import { NextRequest } from "next/server";
import { handleAerialIntake, type AerialIntakeRouteContext } from "@/lib/aerial/imagery-intake";

// HUMAN CONSOLE WRITE. Refused as an assistant upload action.
export const runtime = "nodejs";
export const maxDuration = 60;
export function POST(request: NextRequest, context: AerialIntakeRouteContext) {
  return handleAerialIntake(request, context, "start");
}
