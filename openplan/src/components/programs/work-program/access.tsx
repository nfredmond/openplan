"use client";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { expectedUserHeader, SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { ReportingDrafts } from "./reporting-drafts";

type Scope = {
  userId: string; programId: string; workspaceId?: string; canWrite?: boolean;
  section: "page" | "entries" | "packet history" | "reconciliation" | "review history";
  children: ReactNode;
};
type Access = {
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

function Session({ userId, programId, section, canWrite, children }: Scope) {
  const [denial, setDenial] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const generation = useRef(0);
  const withdraw = useCallback((reason: string | Response) => {
    const attempt = ++generation.current;
    setChecking(false);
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
        const response = await fetch(`/api/programs/${programId}/work-program/reporting`, {
          cache: "no-store", headers: expectedUserHeader(userId),
        });
        const permission = await response.json();
        if (attempt !== generation.current) return;
        if (!response.ok || permission.canWrite === false || !(permission.canManage === true || permission.canWrite === true)) {
          withdraw(typeof permission.error === "string" && permission.error ? permission.error : unavailable);
          return;
        }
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
  return <Authorized userId={userId} withdraw={withdraw}>{children}</Authorized>;
}

function Authorized({ userId, withdraw, children }: Pick<Scope, "userId" | "children"> & Pick<Access, "withdraw">) {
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
      withdraw, check, current: () => active.current,
      async request(url, init, current) {
        if (!active.current) throw new Error(unavailable);
        const headers = new Headers(init?.headers);
        for (const [name, value] of Object.entries(expectedUserHeader(userId))) headers.set(name, value);
        const response = await fetch(url, { ...init, headers });
        if (!current || current()) check(response);
        return response;
      },
    };
  }, [userId, withdraw]);
  return <Context.Provider value={access}>{children}</Context.Provider>;
}
