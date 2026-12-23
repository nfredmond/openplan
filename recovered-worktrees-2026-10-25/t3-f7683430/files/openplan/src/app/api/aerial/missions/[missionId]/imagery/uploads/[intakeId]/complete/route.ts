import { NextRequest } from "next/server";
import { handleAerialIntake, type AerialIntakeRouteContext } from "@/lib/aerial/imagery-intake";

// HUMAN CONSOLE WRITE. Client metadata cannot assert source-photo custody.
export const runtime = "nodejs";
export const maxDuration = 60;
export function POST(request: NextRequest, context: AerialIntakeRouteContext) {
  return handleAerialIntake(request, context, "complete");
}
