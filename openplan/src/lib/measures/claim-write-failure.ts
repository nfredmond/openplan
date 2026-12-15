import { NextResponse } from "next/server";

/** The reference stays reserved even after the original claim is closed. */
export function duplicateClaimReference() {
  return NextResponse.json(
    {
      error: "This recipient already has a claim with that reference number.",
      details: "Check the existing claim. For an allowed correction to a denied or withdrawn claim, use a new reference and identify the original in the description.",
    },
    { status: 409 }
  );
}

/** Return actionable custody refusals, including a database refusal after a raced read. */
export function claimWriteFailure(error: { code?: string; message: string }) {
  if (error.code === "42501") {
    return NextResponse.json({ error: "Your current role cannot make this claim change. Refresh the page." }, { status: 403 });
  }
  if (["PT409", "23514", "23503", "40001", "40P01"].includes(error.code ?? "")) {
    return NextResponse.json({ error: "The claim or its backup cannot change in its current state. Refresh and review the saved record." }, { status: 409 });
  }
  return null;
}
