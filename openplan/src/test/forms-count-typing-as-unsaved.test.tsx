import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { RecordEditControl } from "@/components/projects/record-edit-control";
import { WorkspaceNameField } from "@/components/workspaces/workspace-name-field";
import { hasUnsavedForms } from "@/lib/ui/use-leave-warning";

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a form with typed text counts as unsaved", () => {
  it.each([
    ["a project record", () => (
      <RecordEditControl
        projectId="p" recordId="m" recordType="milestone" canWrite
        values={{ title: "Final design", summary: null, targetDate: null, ownerLabel: null }}
      />
    ), /^Edit/, "Title", "Save changes"],
    ["a workspace name", () => <WorkspaceNameField workspaceId="w" name="Final design" canManage />, "Rename", "Workspace name", "Save"],
  ] as const)("%s, from the first change until it is saved or closed", async (_name, form, open, label, save) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    render(form());
    press(open);
    expect(hasUnsavedForms()).toBe(false);
    // A trailing space is not a change, and the save would not send it.
    fireEvent.change(screen.getByLabelText(label), { target: { value: "Final design " } });
    expect(hasUnsavedForms()).toBe(false);
    fireEvent.change(screen.getByLabelText(label), { target: { value: "Design" } });
    expect(hasUnsavedForms()).toBe(true);
    press("Cancel");
    expect(hasUnsavedForms()).toBe(false);
    press(open);
    fireEvent.change(screen.getByLabelText(label), { target: { value: "Design" } });
    press(save);
    await waitFor(() => expect(hasUnsavedForms()).toBe(false));
  });

  // A form that works out what changed for its save already knows when to ask.
  it("is registered by every form that compares itself with the saved record", () => {
    const root = join(process.cwd(), "src/components");
    const forms = (readdirSync(root, { recursive: true }) as string[])
      .filter((file) => file.endsWith(".tsx"))
      .map((file) => ({ file, source: readFileSync(join(root, file), "utf8") }))
      .filter(({ source }) => /from ["']@\/lib\/api\/(changed-fields|link-changes)["']/.test(source));
    expect(forms.length).toBeGreaterThan(30);
    expect(forms.filter(({ source }) => !/\b(useLeaveWarning|useKeptDraft)\(/.test(source)).map(({ file }) => file)).toEqual([]);
  });
});
