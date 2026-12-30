"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import type { DisclosureItem } from "./explore-results-types";

type ExploreDisclosureCardProps = {
  disclosureItems: DisclosureItem[];
};

export function ExploreDisclosureCard({ disclosureItems }: ExploreDisclosureCardProps) {
  return (
    <Card className="analysis-explore-surface analysis-explore-surface-warning">
      <CardHeader className="gap-3 border-b border-border px-6 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="warning">Draft</StatusBadge>
          <StatusBadge tone="neutral">Source review</StatusBadge>
          <StatusBadge tone="info">Staff approval required</StatusBadge>
        </div>
        <div className="space-y-2">
          <CardTitle className="text-[1.02rem] font-semibold text-foreground"><h2 className="min-w-0 [overflow-wrap:anywhere]">Methods, assumptions, and AI disclosure</h2></CardTitle>
          <CardDescription className="max-w-xl text-sm leading-6 text-muted-foreground">
            Include these limits when sharing results.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 px-6 py-5">
        <div className="rounded-[0.5rem] border border-amber-400/18 bg-amber-400/8 p-4">
          <p className="text-label font-semibold text-status-warn">Before sharing</p>
          <p className="mt-3 text-sm leading-6 text-foreground">
            Check citations, data quality and equity impacts before sharing these preliminary findings.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {disclosureItems.map((item) => (
            <div key={item.title} className="rounded-[0.5rem] border border-border bg-black/18 px-4 py-3 ">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-foreground">{item.title}</p>
                <StatusBadge tone={item.tone}>{item.tone === "warning" ? "Review" : item.tone === "info" ? "Disclosure" : "Assumption"}</StatusBadge>
              </div>
              <p className="mt-3 text-xs leading-5 text-muted-foreground">{item.detail}</p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
