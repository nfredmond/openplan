import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AerialMissionStatusEditor } from "@/components/aerial/aerial-mission-status-editor";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it.each([true, false])("keeps the status control focused and blocks duplicate changes (saved %s)", async (ok) => {
  const pending = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn(() => pending.promise));
  render(<AerialMissionStatusEditor missionId="one" currentStatus="planned" />);
  const select = screen.getByRole("combobox", { name: "Update mission status" });
  select.focus();
  fireEvent.change(select, { target: { value: "active" } });
  expect(select).toHaveFocus();
  expect(select).toBeEnabled();
  expect(select).toHaveAttribute("aria-disabled", "true");
  fireEvent.change(select, { target: { value: "complete" } });
  expect(fetch).toHaveBeenCalledTimes(1);
  pending.resolve(Response.json({}, { status: ok ? 200 : 500 }));
  await waitFor(() => expect(select).not.toHaveAttribute("aria-disabled", "true"));
  expect(select).toHaveFocus();
  expect(select).toHaveValue(ok ? "active" : "planned");
  expect(refresh).toHaveBeenCalledTimes(ok ? 1 : 0);
});
