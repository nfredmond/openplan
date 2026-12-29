import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ParticipationDashboard } from "@/components/engagement/participation-dashboard";
import { classifyHotspots } from "@/lib/engagement/hotspots";
import { buildDailyIntake } from "@/lib/engagement/participation-dashboard";
import { summarizeEngagementItems } from "@/lib/engagement/summary";

it.each([false, true])("describes only the sentiment evidence available (%s)", (sentimentAvailable) => {
  render(<ParticipationDashboard counts={summarizeEngagementItems([], [])} categories={[]} intake={buildDailyIntake([])}
    hotspots={classifyHotspots([], { sentimentAvailable })} />);
  expect(Boolean(screen.queryByText(/Earlier AI labels/))).toBe(sentimentAvailable);
  expect(Boolean(screen.queryByText(/Sentiment was not assessed/))).toBe(!sentimentAvailable);
  expect(screen.queryByText(/Sentiment is AI-derived|DBSCAN/)).toBeNull();
});
