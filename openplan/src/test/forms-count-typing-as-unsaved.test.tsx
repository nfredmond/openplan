import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { ProjectFundingProfileEditor } from "@/components/projects/project-funding-profile-editor";
import { RecordEditControl } from "@/components/projects/record-edit-control";
import { WorkspaceNameField } from "@/components/workspaces/workspace-name-field";
import { mayHaveUnsavedWork, watchForUnsavedWork } from "@/lib/ui/unsaved-work";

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
    expect(mayHaveUnsavedWork()).toBe(false);
    // A trailing space is not a change, and the save would not send it.
    fireEvent.change(screen.getByLabelText(label), { target: { value: "Final design " } });
    expect(mayHaveUnsavedWork()).toBe(false);
    fireEvent.change(screen.getByLabelText(label), { target: { value: "Design" } });
    expect(mayHaveUnsavedWork()).toBe(true);
    press("Cancel");
    expect(mayHaveUnsavedWork()).toBe(false);
    press(open);
    fireEvent.change(screen.getByLabelText(label), { target: { value: "Design" } });
    press(save);
    await waitFor(() => expect(mayHaveUnsavedWork()).toBe(false));
  });

  it("stops counting once saved, though the form stays open, and leaves the rest of the page alone", async () => {
    const stop = watchForUnsavedWork();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    render(<><ProjectFundingProfileEditor projectId="p" /><label>Reply<input /></label></>);
    const type = (label: string | RegExp, value: string) => {
      fireEvent.focus(screen.getByLabelText(label));
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    };
    type(/^Funding need/, "250000");
    type(/^Local match/, "25000");
    expect(mayHaveUnsavedWork()).toBe(true);
    press(/^Save/);
    await waitFor(() => expect(mayHaveUnsavedWork()).toBe(false));
    expect(screen.getByLabelText(/^Funding need/)).toHaveValue("250000");

    type("Reply", "Half a sentence");
    type(/^Funding need/, "300000");
    press(/^Save/);
    await screen.findByText("Funding profile saved.");
    expect(mayHaveUnsavedWork()).toBe(true);
    type("Reply", "");
    await waitFor(() => expect(mayHaveUnsavedWork()).toBe(false));
    stop();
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
