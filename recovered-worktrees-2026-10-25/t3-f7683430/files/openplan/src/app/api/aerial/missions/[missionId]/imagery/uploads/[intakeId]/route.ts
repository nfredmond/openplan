import { NextRequest } from "next/server";
import { handleAerialIntake, type AerialIntakeRouteContext } from "@/lib/aerial/imagery-intake";

// HUMAN CONSOLE WRITE. Cancellation retires unpublished intake only.
export const runtime = "nodejs";
export const maxDuration = 60;
export function GET(request: NextRequest, context: AerialIntakeRouteContext) {
  return handleAerialIntake(request, context, "status");
}
export function DELETE(request: NextRequest, context: AerialIntakeRouteContext) {
  return handleAerialIntake(request, context, "cancel");
}
