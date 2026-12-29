import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WorkspaceTeamPanel } from "@/components/workspaces/workspace-team-panel";
import { confirmDestructiveAction, confirmDialogText, declineConfirmation } from "./helpers/confirm-dialog";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";

type FetchArgs = { url: string; init?: RequestInit };

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

let fetchCalls: FetchArgs[] = [];
let membersBody: unknown;
let invitationsBody: unknown;
let mutationResponse: Response | null;

function installFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, init });
      if (url.startsWith("/api/workspaces/members") && (!init?.method || init.method === "GET")) {
        return jsonResponse(membersBody);
      }
      if (url.startsWith("/api/workspaces/invitations") && (!init?.method || init.method === "GET")) {
        return jsonResponse(invitationsBody);
      }
      return mutationResponse ?? jsonResponse({});
    })
  );
}

beforeEach(() => {
  fetchCalls = [];
  refreshMock.mockClear();
  mutationResponse = null;
  invitationsBody = { invitations: [], memberCount: 2 };
  membersBody = {
    callerUserId: OWNER_ID,
    members: [
      { userId: OWNER_ID, email: "owner@agency.gov", role: "owner", joinedAt: "2026-07-01T00:00:00Z" },
      { userId: MEMBER_ID, email: "planner@agency.gov", role: "member", joinedAt: "2026-07-02T00:00:00Z" },
    ],
  };
  installFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WorkspaceTeamPanel members management", () => {
  it("renders nothing for non-managers", () => {
    const { container } = render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage={false} />);
    expect(container).toBeEmptyDOMElement();
    expect(fetchCalls).toHaveLength(0);
  });

  it("refreshes a private, read-only sheet and returns to the individual controls", async () => {
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG" canManage />);
    await screen.findByText("owner@agency.gov");
    const live = { id: "1", email: "live@example.org", role: "viewer", status: "pending", expires_at: "2027-01-01T00:00:00Z" };
    invitationsBody = {
      memberCount: 1, reviewedAt: "2026-12-29T00:00:00Z",
      invitations: [live, { ...live, id: "2", email: "expired@example.org", expires_at: "2026-12-29T00:00:00Z" }],
    };
    membersBody = { members: [{ userId: OWNER_ID, email: null, role: "owner", joinedAt: null }] };
    fireEvent.click(screen.getByText("Review access"));
    const sheet = await screen.findByRole("region", { name: "Workspace access review" });
    expect(screen.getByRole("heading", { name: "Team access review" })).toHaveFocus();
    await screen.findByText("Print review");
    expect(sheet).toHaveTextContent("Foothill COG");
    expect(sheet).toHaveTextContent("Unknown email");
    expect(sheet).toHaveTextContent("live@example.org");
    expect(sheet).not.toHaveTextContent("expired@example.org");
    expect(sheet).toHaveTextContent("public links");
    expect(sheet).toHaveTextContent("contract information with separate restrictions");
    expect(sheet).toHaveTextContent("Read everything, change nothing.");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(fetchCalls.some(({ url }) => url.includes("pendingOnly=1"))).toBe(true);
    invitationsBody = { memberCount: 1, reviewedAt: "2026-12-29T01:00:00Z", invitations: [{ ...live, status: "revoked" }] };
    fireEvent.click(screen.getByText("Refresh review"));
    await screen.findByText(/No invitations await/);
    expect(sheet).not.toHaveTextContent("live@example.org");
    membersBody = {};
    fireEvent.click(screen.getByText("Refresh review"));
    await screen.findByRole("alert");
    expect(screen.queryByText("Print review")).toBeNull();
    expect(sheet).not.toHaveTextContent("Unknown email");
    fireEvent.click(screen.getByText("Manage team"));
    expect(await screen.findByLabelText("Work email")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Team" })).toHaveFocus();
    expect(fetchCalls.every(({ init }) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("keeps the list after a refused change, and shows none after a reload that fails", async () => {
    const noInvitations = /No pending invitations/;
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG" canManage />);
    await screen.findByText(noInvitations);

    mutationResponse = jsonResponse({ error: "Only an owner can do that." }, 403);
    fireEvent.change(screen.getByLabelText("Role for planner@agency.gov"), { target: { value: "viewer" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Only an owner can do that.");
    expect(screen.getByText("planner@agency.gov")).toBeInTheDocument();
    expect(screen.getByText(noInvitations)).toBeInTheDocument();

    // The change is saved, then the list that follows it comes back cut off.
    mutationResponse = null;
    invitationsBody = {};
    fireEvent.change(screen.getByLabelText("Role for planner@agency.gov"), { target: { value: "viewer" } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Could not read the whole team"));
    expect(screen.queryByText("planner@agency.gov")).toBeNull();
    expect(screen.queryByText(noInvitations)).toBeNull();
  });

  it("lists members with email, role, and a role select", async () => {
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    expect(await screen.findByText("owner@agency.gov")).toBeInTheDocument();
    expect(screen.getByText("planner@agency.gov")).toBeInTheDocument();
    expect(screen.getByText("(you)")).toBeInTheDocument();
    expect(screen.getByLabelText("Role for planner@agency.gov")).toHaveValue("member");
  });

  /**
   * The rows printed the stored value, "owner" and "member", beside menus that
   * said "Owner" and "Member".
   */
  it("writes a role the same way in the row as in its menu", async () => {
    invitationsBody = {
      invitations: [
        {
          id: "i-1",
          email: "open@agency.gov",
          role: "admin",
          status: "pending",
          expires_at: "2099-01-01T00:00:00Z",
          created_at: "2026-12-01T18:00:00Z",
          accepted_at: null,
          declined_at: null,
          revoked_at: null,
        },
        {
          id: "i-2",
          email: "declined@agency.gov",
          role: "viewer",
          status: "declined",
          expires_at: "2099-01-01T00:00:00Z",
          created_at: "2026-12-01T18:00:00Z",
          accepted_at: null,
          declined_at: "2026-12-24T18:00:00Z",
          revoked_at: null,
        },
      ],
    };
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);

    const members = await screen.findByRole("list", { name: "Workspace members" });
    const [ownerRow, memberRow] = within(members).getAllByRole("listitem");
    expect(within(ownerRow).getByText("Owner", { selector: "span" })).toBeInTheDocument();
    expect(within(memberRow).getByText("Member", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Pending invitations" })).toHaveTextContent("open@agency.gov · Admin");
    expect(screen.getByRole("list", { name: "Recent invitations" })).toHaveTextContent(
      "declined@agency.gov · Viewer · Declined",
    );
    for (const stored of ["owner", "member", "admin", "viewer"]) {
      expect(screen.queryByText(new RegExp(`(^|· )${stored}( ·|$)`))).toBeNull();
    }
  });

  /**
   * The role menu is not full width, so an inline label shared its line and
   * sat to its left while "Work email" sat above its field.
   */
  it("puts both invite labels on their own line above the field", () => {
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    for (const id of ["invite-email", "invite-role"]) {
      const label = document.querySelector(`label[for="${id}"]`);
      expect(label, id).not.toBeNull();
      expect(label!.classList.contains("block"), id).toBe(true);
      expect(label!.nextElementSibling, id).toBe(document.getElementById(id));
    }
  });

  it("offers Viewer in the invite role select with its one-line description", async () => {
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    const select = screen.getByLabelText("Role");
    fireEvent.change(select, { target: { value: "viewer" } });
    expect(select).toHaveValue("viewer");
    expect(screen.getByText("Read everything, change nothing.")).toBeInTheDocument();
  });

  it("PATCHes the members API when a role is changed", async () => {
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    const select = await screen.findByLabelText("Role for planner@agency.gov");
    fireEvent.change(select, { target: { value: "viewer" } });

    await waitFor(() => {
      const patch = fetchCalls.find((call) => call.init?.method === "PATCH");
      expect(patch).toBeDefined();
      expect(patch?.url).toBe("/api/workspaces/members");
      expect(JSON.parse(String(patch?.init?.body))).toEqual({
        workspaceId: WORKSPACE_ID,
        userId: MEMBER_ID,
        role: "viewer",
      });
    });
  });

  it("confirms before removing, naming the loss of access", async () => {
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    const removeButton = await screen.findByRole("button", { name: "Remove" });
    fireEvent.click(removeButton);

    expect(await confirmDialogText()).toContain("lose access");
    await declineConfirmation();
    // Declined: no DELETE issued.
    expect(fetchCalls.some((call) => call.init?.method === "DELETE")).toBe(false);
  });

  it("labels self-removal as leaving and DELETEs on confirm", async () => {
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    const leaveButton = await screen.findByRole("button", { name: "Leave" });
    fireEvent.click(leaveButton);
    await confirmDestructiveAction("Leave this workspace");

    await waitFor(() => {
      const del = fetchCalls.find((call) => call.init?.method === "DELETE");
      expect(del).toBeDefined();
      expect(JSON.parse(String(del?.init?.body))).toEqual({
        workspaceId: WORKSPACE_ID,
        userId: OWNER_ID,
      });
    });
  });

  it("renders API error copy verbatim", async () => {
    mutationResponse = jsonResponse(
      { error: "This workspace's last owner cannot be demoted or removed. Promote another owner first." },
      409
    );
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    const leaveButton = await screen.findByRole("button", { name: "Leave" });
    fireEvent.click(leaveButton);
    await confirmDestructiveAction("Leave this workspace");

    expect(
      await screen.findByText(
        "This workspace's last owner cannot be demoted or removed. Promote another owner first."
      )
    ).toBeInTheDocument();
  });

  /**
   * Self-affecting mutations invalidate this panel's own authority: `canManage`
   * comes from the server, and the members API answers 403 to a non-manager and
   * 404 to a non-member. The panel must hand the question back to the server
   * rather than keep rendering management UI its next request would be refused.
   */
  describe("self-affecting mutations", () => {
    function memberListCalls() {
      return fetchCalls.filter((call) => call.url.startsWith("/api/workspaces/members?")).length;
    }

    it("refreshes the page after leaving, and does not re-list a workspace it just left", async () => {
      render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
      const leaveButton = await screen.findByRole("button", { name: "Leave" });
      const listsBefore = memberListCalls();

      fireEvent.click(leaveButton);
      await confirmDestructiveAction("Leave this workspace");

      await waitFor(() => expect(refreshMock).toHaveBeenCalled());
      expect(await screen.findByText(/You left this workspace\./)).toBeInTheDocument();
      expect(memberListCalls()).toBe(listsBefore);
    });

    it("refreshes the page when the caller demotes themselves out of management", async () => {
      // Two owners, so demoting yourself is a change the API would actually allow.
      membersBody = {
        callerUserId: OWNER_ID,
        members: [
          { userId: OWNER_ID, email: "owner@agency.gov", role: "owner", joinedAt: "2026-07-01T00:00:00Z" },
          { userId: MEMBER_ID, email: "second-owner@agency.gov", role: "owner", joinedAt: "2026-07-02T00:00:00Z" },
        ],
      };
      render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
      const select = await screen.findByLabelText("Role for owner@agency.gov");
      const listsBefore = memberListCalls();

      fireEvent.change(select, { target: { value: "viewer" } });

      await waitFor(() => {
        const patch = fetchCalls.find((call) => call.init?.method === "PATCH");
        expect(JSON.parse(String(patch?.init?.body))).toEqual({
          workspaceId: WORKSPACE_ID,
          userId: OWNER_ID,
          role: "viewer",
        });
      });
      await waitFor(() => expect(refreshMock).toHaveBeenCalled());
      expect(await screen.findByText(/cannot manage this team/)).toBeInTheDocument();
      expect(memberListCalls()).toBe(listsBefore);
    });

    it("refreshes AND re-lists when the caller demotes themselves but still manages", async () => {
      membersBody = {
        callerUserId: OWNER_ID,
        members: [
          { userId: OWNER_ID, email: "owner@agency.gov", role: "owner", joinedAt: "2026-07-01T00:00:00Z" },
          { userId: MEMBER_ID, email: "second-owner@agency.gov", role: "owner", joinedAt: "2026-07-02T00:00:00Z" },
        ],
      };
      render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
      const select = await screen.findByLabelText("Role for owner@agency.gov");
      const listsBefore = memberListCalls();

      fireEvent.change(select, { target: { value: "admin" } });

      await waitFor(() => expect(refreshMock).toHaveBeenCalled());
      // An admin may still read the roster, so the panel stays truthful about it.
      await waitFor(() => expect(memberListCalls()).toBe(listsBefore + 1));
    });

    it("leaves the roster alone when someone ELSE is changed", async () => {
      render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
      const select = await screen.findByLabelText("Role for planner@agency.gov");
      const listsBefore = memberListCalls();

      fireEvent.change(select, { target: { value: "viewer" } });

      await waitFor(() => expect(memberListCalls()).toBe(listsBefore + 1));
      expect(refreshMock).not.toHaveBeenCalled();
    });
  });

  it("hides the role select and remove button for an owner row when the caller is an admin", async () => {
    membersBody = {
      callerUserId: MEMBER_ID,
      members: [
        { userId: OWNER_ID, email: "owner@agency.gov", role: "owner", joinedAt: "2026-07-01T00:00:00Z" },
        { userId: MEMBER_ID, email: "admin@agency.gov", role: "admin", joinedAt: "2026-07-02T00:00:00Z" },
      ],
    };
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    expect(await screen.findByText("owner@agency.gov")).toBeInTheDocument();
    expect(screen.queryByLabelText("Role for owner@agency.gov")).toBeNull();
    // The admin can still act on their own row.
    expect(screen.getByLabelText("Role for admin@agency.gov")).toBeInTheDocument();
  });
});

/**
 * The list API returns every invitation, but the panel drew only the pending
 * ones, so a declined invitation vanished and a lapsed one stayed "pending"
 * forever. The owner now sees what became of each, and can ask again.
 */
describe("WorkspaceTeamPanel invitation outcomes", () => {
  function invitation(overrides: Record<string, unknown>) {
    return {
      role: "member",
      status: "pending",
      expires_at: "2099-01-01T18:00:00Z",
      created_at: "2026-12-01T18:00:00Z",
      accepted_at: null,
      declined_at: null,
      revoked_at: null,
      ...overrides,
    };
  }

  // 18:00 UTC is the same calendar day in every US time zone and in UTC.
  const FOUR_OUTCOMES = [
    invitation({ id: "i-open", email: "open@agency.gov" }),
    invitation({
      id: "i-declined",
      email: "declined@agency.gov",
      role: "viewer",
      status: "declined",
      declined_at: "2026-12-24T18:00:00Z",
    }),
    invitation({ id: "i-joined", email: "joined@agency.gov", status: "accepted", accepted_at: "2026-12-20T18:00:00Z" }),
    invitation({ id: "i-lapsed", email: "lapsed@agency.gov", expires_at: "2026-12-10T18:00:00Z" }),
  ];

  it("keeps the withdrawal on record without offering to invite a current member again", async () => {
    invitationsBody = { invitations: [
      invitation({ id: "old", email: " Planner@Agency.gov ", status: "revoked" }),
      invitation({ id: "other", email: "other@agency.gov", status: "revoked" }),
    ] };
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Agency" canManage />);
    const recent = within(await screen.findByRole("list", { name: "Recent invitations" }));
    expect(recent.getAllByText(/Withdrawn/)).toHaveLength(2);
    const button = recent.getByRole("button", { name: "Invite again" });
    expect(button.closest("li")).toHaveTextContent("other@agency.gov");
  });

  it("dates pending and recent invitations alike on the workspace day", async () => {
    invitationsBody = { invitations: [
      invitation({ id: "open", email: "open@agency.gov", expires_at: "2099-01-08T01:00:00Z" }),
      invitation({ id: "old", email: "old@agency.gov", status: "revoked", revoked_at: "2026-12-25T01:00:00Z" }),
    ] };
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Agency" canManage timeZone="America/Chicago" />);
    expect(await screen.findByText(/expires Jan 7, 2099/)).toBeVisible();
    expect(screen.getByText(/Withdrawn Dec 24, 2026/)).toBeVisible();
  });

  it("says what became of each invitation and keeps a lapsed one out of pending", async () => {
    invitationsBody = { invitations: FOUR_OUTCOMES };
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);

    const recent = within(await screen.findByRole("list", { name: "Recent invitations" }));
    expect(recent.getByText(/Declined Dec 24, 2026/)).toBeInTheDocument();
    expect(recent.getByText(/Joined Dec 20, 2026/)).toBeInTheDocument();
    expect(recent.getByText(/Expired Dec 10, 2026/)).toBeInTheDocument();
    expect(recent.queryByText("open@agency.gov")).toBeNull();

    const pending = within(screen.getByRole("list", { name: "Pending invitations" }));
    expect(pending.getByText("open@agency.gov")).toBeInTheDocument();
    expect(pending.queryByText("lapsed@agency.gov")).toBeNull();
    expect(screen.getByText(/1 pending invitation$/)).toBeInTheDocument();
  });

  it("refills the form from a declined invitation without sending anything", async () => {
    invitationsBody = { invitations: FOUR_OUTCOMES };
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);

    const recent = within(await screen.findByRole("list", { name: "Recent invitations" }));
    // Declined and expired can be asked again; someone who joined cannot.
    const again = recent.getAllByRole("button", { name: "Invite again" });
    expect(again).toHaveLength(2);
    fireEvent.click(again[0]);

    expect(screen.getByLabelText("Work email")).toHaveValue("declined@agency.gov");
    expect(screen.getByLabelText("Role")).toHaveValue("viewer");
    expect(fetchCalls.some((call) => call.init?.method === "POST")).toBe(false);
  });

  it("hides an old answer once the same address has a newer invitation", async () => {
    invitationsBody = {
      invitations: [
        invitation({ id: "i-new", email: "Declined@agency.gov", created_at: "2026-12-25T18:00:00Z" }),
        FOUR_OUTCOMES[1],
      ],
    };
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);

    expect(await screen.findByRole("list", { name: "Pending invitations" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Recent invitations" })).toBeNull();
    expect(screen.queryByText(/Declined Dec 24/)).toBeNull();
  });

  it("shows no more than five past invitations", async () => {
    invitationsBody = {
      invitations: Array.from({ length: 7 }, (_, index) =>
        invitation({
          id: `i-${index}`,
          email: `person${index}@agency.gov`,
          status: "revoked",
          revoked_at: "2026-12-24T18:00:00Z",
        })
      ),
    };
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);

    const recent = within(await screen.findByRole("list", { name: "Recent invitations" }));
    expect(recent.getAllByRole("listitem")).toHaveLength(5);
    expect(recent.getAllByText(/Withdrawn Dec 24, 2026/)).toHaveLength(5);
    expect(recent.getAllByRole("button", { name: "Invite again" })).toHaveLength(5);
  });

  it("orders past invitations by when they were answered, not when they were created", async () => {
    // The API sends newest-created first. The oldest invitation was declined
    // today, after six later ones had joined, and one answer has no date.
    const joined = Array.from({ length: 6 }, (_, index) =>
      invitation({
        id: `i-joined-${index}`,
        email: `joined${index}@agency.gov`,
        status: "accepted",
        created_at: `2026-12-${String(20 - index).padStart(2, "0")}T18:00:00Z`,
        accepted_at: `2026-12-${String(21 - index).padStart(2, "0")}T18:00:00Z`,
      })
    );
    invitationsBody = {
      invitations: [
        invitation({ id: "i-undated", email: "undated@agency.gov", status: "revoked", created_at: "2026-12-22T18:00:00Z" }),
        ...joined,
        invitation({
          id: "i-first",
          email: "first@agency.gov",
          status: "declined",
          created_at: "2026-12-01T18:00:00Z",
          declined_at: "2026-12-24T18:00:00Z",
        }),
      ],
    };
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);

    const rows = within(await screen.findByRole("list", { name: "Recent invitations" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent?.match(/^\S+@agency\.gov/)?.[0])).toEqual([
      "first@agency.gov",
      "joined0@agency.gov",
      "joined1@agency.gov",
      "joined2@agency.gov",
      "joined3@agency.gov",
    ]);
    expect(rows[0]).toHaveTextContent("Declined Dec 24, 2026");
    expect(rows[1]).toHaveTextContent("Joined Dec 21, 2026");
  });

  it("offers the new link as a ready-written email in the planner's own mail program", async () => {
    const url = "https://openplan.example/invitations/tok_en-123?a=1&b=2";
    mutationResponse = jsonResponse({ invitationUrl: url, email: "new.person+gis@agency.gov" }, 201);
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    await screen.findByText("owner@agency.gov");

    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "new.person+gis@agency.gov" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));

    const link = await screen.findByRole("link", { name: "Email the link" });
    const href = link.getAttribute("href") ?? "";
    expect(href.startsWith("mailto:new.person%2Bgis@agency.gov?subject=")).toBe(true);
    expect(href).toContain(encodeURIComponent(url));
    // The link's own ? and & must not end the body early.
    const written = new URLSearchParams(href.slice(href.indexOf("?")));
    const body = written.get("body");
    expect(body).toContain(url);
    // The agency is named, or the email reads like a stranger's link.
    expect(written.get("subject")).toBe("Invitation to Foothill COG & Transit on OpenPlan");
    expect(body).toContain("I invited you to Foothill COG & Transit on OpenPlan.");
    // A signed-out visitor lands on sign-up, and many invited people have no account yet.
    expect(body).toContain("sign in or create an account with this email address");
    // The whole link is readable on a phone: its own line, wrapped, above the buttons.
    const shown = screen.getByText(url);
    expect(shown).toHaveClass("block", "break-all");
    expect(shown.nextElementSibling).toContainElement(link);
  });

  it.each([
    { reissued: true, shown: 1 },
    { reissued: false, shown: 0 },
  ])("says so only when a new link cancels an earlier one: $reissued", async ({ reissued, shown }) => {
    mutationResponse = jsonResponse({ invitationUrl: "https://openplan.example/i/2", email: "new@agency.gov", reissued });
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    await screen.findByText("owner@agency.gov");

    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "new@agency.gov" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));

    await screen.findByText("https://openplan.example/i/2");
    expect(screen.queryAllByText("The earlier link for new@agency.gov no longer works.")).toHaveLength(shown);
  });

  it("asks before withdrawing, then stops offering the dead link", async () => {
    invitationsBody = { invitations: [FOUR_OUTCOMES[0]] };
    mutationResponse = jsonResponse({
      invitationId: "i-open",
      invitationUrl: "https://openplan.example/i/3",
      email: "open@agency.gov",
    });
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    await screen.findByRole("button", { name: "Withdraw" });
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "open@agency.gov" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));
    await screen.findByText("https://openplan.example/i/3");
    await waitFor(() => expect(screen.getByRole("button", { name: "Withdraw" })).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(await confirmDialogText()).toContain("Withdraw the invitation to open@agency.gov?");
    await declineConfirmation();
    expect(fetchCalls.some((call) => call.init?.method === "DELETE")).toBe(false);
    expect(screen.getByText("https://openplan.example/i/3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    await confirmDestructiveAction("Withdraw invitation");
    await waitFor(() => expect(screen.queryByText("https://openplan.example/i/3")).toBeNull());
    const sent = fetchCalls.find((call) => call.init?.method === "DELETE");
    expect(JSON.parse(String(sent?.init?.body))).toEqual({ workspaceId: WORKSPACE_ID, invitationId: "i-open" });
  });

  it("no longer says that signing in is enough to join", async () => {
    render(<WorkspaceTeamPanel workspaceId={WORKSPACE_ID} workspaceName="Foothill COG & Transit" canManage />);
    expect(
      await screen.findByText("No pending invitations. People join after they open your link and accept.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/once they sign in/)).toBeNull();
  });
});
