"use client";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { expectedUserHeader, SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import type { WorkProgramPreparation, WorkProgramRevision } from "@/lib/programs/work-program/types";
import { ReportingDrafts } from "./reporting-drafts";

type Scope = {
  userId: string; programId: string; workspaceId?: string; canWrite?: boolean;
  section: "page" | "entries" | "packet history" | "reconciliation" | "review history";
  children: ReactNode;
};
type Access = {
  preparation?: WorkProgramPreparation;
  request: (url: string, init?: RequestInit, current?: () => boolean) => Promise<Response>;
  withdraw: (reason: string | Response) => void;
  current: () => boolean;
  check: (response: Response) => void;
};
const Context = createContext<Access | null>(null);
export const useProgramAccess = () => useContext(Context);
const unavailable = "Access to this work program could not be confirmed. Sign in with the original account and reload.";

/** The page has one access lifetime, including the independently mounted editors.
 * Keep owner-scoped backups outside it so withdrawal never discards a draft. */
export function WorkProgramAccess(props: Scope) {
  const parent = useProgramAccess();
  if (parent) return props.children;
  const owner = `${props.workspaceId}:${props.programId}:${props.userId}`;
  return <ReportingDrafts owner={owner}>
    <Session key={`${owner}:${props.canWrite}`} {...props}/>
  </ReportingDrafts>;
}

// Reporting can predate a concurrent save, but its immutable revisions must
// still appear in the preparation returned by the later read.
type Version = Pick<WorkProgramRevision, "id" | "revision" | "content_sha256">;
function currentPreparation({ latest, revisions, sources }: WorkProgramPreparation, reported: Version[]) {
  if (!Array.isArray(sources) || !Array.isArray(revisions) || !Array.isArray(reported)) return false;
  if (latest === null) return revisions.length === 0 && reported.length === 0;
  const history = new Map(revisions.map(row => [row.id, row]));
  const matches = (row: Version) => {
    const saved = history.get(row.id);
    return saved && saved.revision === row.revision && saved.content_sha256 === row.content_sha256;
  };
  return Boolean(latest.content_json) && matches(latest) &&
    revisions.every(row => row.revision <= latest.revision) && reported.every(matches);
}

function Session({ userId, programId, section, canWrite, children }: Scope) {
  const [denial, setDenial] = useState<string | null>(null);
  const [preparation, setPreparation] = useState<WorkProgramPreparation>();
  const [checking, setChecking] = useState(false);
  const generation = useRef(0);
  const withdraw = useCallback((reason: string | Response) => {
    const attempt = ++generation.current;
    setChecking(false);
    setPreparation(undefined);
    setDenial(typeof reason === "string" ? reason : unavailable);
    if (typeof reason !== "string") {
      // Withdraw at the headers. The original body still belongs to save settlement.
      void reason.clone().json().then(body => {
        if (attempt === generation.current && typeof body?.error === "string" && body.error) setDenial(body.error);
      }).catch(() => { /* A denial does not require a readable body. */ });
    }
  }, []);
  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return;
    const { data: { subscription } } = createClient().auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || session?.user?.id !== userId) withdraw(session ? SIGNED_IN_AS_ANOTHER.error : unavailable);
    });
    return () => subscription.unsubscribe();
  }, [userId, withdraw]);

  async function reload() {
    // The page also contains server-rendered preparation and review data.
    // Verify its writer before mounting it again. Individual panels start with their own GET.
    const attempt = ++generation.current;
    if (section === "page") {
      if (!canWrite) { window.location.reload(); return; }
      setChecking(true);
      try {
        const url = `/api/programs/${programId}/work-program`;
        const options = { cache: "no-store", headers: expectedUserHeader(userId) } as const;
        const response = await fetch(`${url}/reporting`, options);
        const permission = await response.json();
        if (attempt !== generation.current) return;
        if (!response.ok || permission.canWrite === false || !(permission.canManage === true || permission.canWrite === true)) {
          withdraw(typeof permission.error === "string" && permission.error ? permission.error : unavailable);
          return;
        }
        // A new editor must match drafts against the current proposal and its
        // immutable history, never the page snapshot from before withdrawal.
        const proposal = await fetch(url, options);
        if (!proposal.ok) throw new Error(unavailable);
        const current: WorkProgramPreparation = await proposal.json();
        if (attempt !== generation.current) return;
        if (!currentPreparation(current, permission.revisions)) throw new Error(unavailable);
        setPreparation(current);
      } catch {
        if (attempt === generation.current) withdraw(unavailable);
        return;
      }
      setChecking(false);
    }
    setDenial(null);
  }
  if (denial) return <section className="space-y-3">
    <p role="alert">{denial}</p>
    {section === "entries" && <p>Reporting unavailable. Reload entries to try again.</p>}
    <Button type="button" variant="outline" disabled={checking} onClick={reload}>Reload {section === "page" ? "work program" : section}</Button>
  </section>;
  return <Authorized userId={userId} withdraw={withdraw} preparation={preparation}>{children}</Authorized>;
}

function Authorized({ userId, withdraw, children, preparation }: Pick<Scope, "userId" | "children"> & Pick<Access, "withdraw" | "preparation">) {
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const access = useMemo<Access>(() => {
    function check(response: Response) {
      if (!active.current || ![401, 403, 404].includes(response.status)) return;
      active.current = false;
      withdraw(response);
    }
    return {
      preparation, withdraw, check, current: () => active.current,
      async request(url, init, current) {
        if (!active.current) throw new Error(unavailable);
        const headers = new Headers(init?.headers);
        for (const [name, value] of Object.entries(expectedUserHeader(userId))) headers.set(name, value);
        const response = await fetch(url, { ...init, headers });
        if (!current || current()) check(response);
        return response;
      },
    };
  }, [userId, withdraw, preparation]);
  return <Context.Provider value={access}>{children}</Context.Provider>;
}
