import Link from "next/link";
import { OpenPlanWordmark } from "@/components/openplan-wordmark";
import { redirect } from "next/navigation";
import { NavLinkPill } from "@/components/nav/nav-link-pill";
import { navLabel } from "@/components/nav/nav-registry";
import { createClient } from "@/lib/supabase/server";

export async function TopNav() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Authed links resolve through the shared nav registry so this header can
  // never call a surface something the rail does not. The unauthenticated
  // links are public pages outside the registry's scope.
  const navLinks = user
    ? ["/dashboard", "/explore", "/invoicing"].map((href) => ({
        href,
        label: navLabel(href),
      }))
    : [
        { href: "/#project", label: "How it works" },
        { href: "/#modules", label: "Modules" },
        { href: "/#planner-agent", label: "Planner Agent" },
        { href: "/contact", label: "Contact" },
      ];

  async function handleSignOut() {
    "use server";
    const actionSupabase = await createClient();
    await actionSupabase.auth.signOut();
    redirect("/");
  }

  return (
    <header className="border-b border-border bg-background">
      <div className="public-header-inner">
        <OpenPlanWordmark />
        <nav aria-label="Primary" className="public-header-nav">
          {navLinks.map((link) => (
            <NavLinkPill key={link.href} href={link.href} label={link.label} />
          ))}
        </nav>
        {user ? (
          <form action={handleSignOut} className="public-account-links">
            <button type="submit" className="min-h-11 text-sm font-semibold hover:underline">
              Sign out
            </button>
          </form>
        ) : (
          <div className="public-account-links">
            <Link href="/sign-in" className="inline-flex min-h-11 items-center text-sm font-semibold hover:underline">
              Sign in
            </Link>
            <Link href="/sign-up" className="top-nav-primary-link">
              <span className="hidden min-[28rem]:inline">Create free workspace</span>
              <span className="min-[28rem]:hidden">Sign up</span>
            </Link>
          </div>
        )}
      </div>
    </header>
  );
}
