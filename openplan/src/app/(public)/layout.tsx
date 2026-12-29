import { publicOperator } from "@/lib/public-operator";
import Link from "next/link";
import { TopNav } from "@/components/top-nav";
import { OpenPlanWordmark } from "@/components/openplan-wordmark";
import "./public-site.css";

export default function PublicLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const operator = publicOperator();
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <TopNav />
      <main id="main-content" tabIndex={-1} className="public-main">{children}</main>
      <footer className="border-t border-border">
        <div className="public-footer-inner">
          <div className="space-y-2">
            <OpenPlanWordmark />
            <p className="text-sm text-muted-foreground">
              {operator.customized
                ? `Free, open-source planning software. ${operator.name} operates this site.${operator.contact}`
                : "Free, open-source planning software from Nat Ford Planning"}
            </p>
          </div>
          <nav aria-label="Footer" className="grid gap-x-10 gap-y-4 text-sm md:grid-cols-2">
            <div>
              <h2 className="mb-2 font-semibold">Workspace access</h2>
              <ul>
                <li><Link href="/sign-up">Sign up</Link></li>
                <li><Link href="/sign-in">Sign in</Link></li>
              </ul>
            </div>
            <div>
              <h2 className="mb-2 font-semibold">Resources</h2>
              <ul>
                <li><Link href="/examples">Evidence catalog</Link></li>
                <li><Link href="/contact">Contact</Link></li>
                <li><Link href="/terms">Terms of use</Link></li>
                <li><Link href="/privacy">Privacy practices</Link></li>
                <li><Link href="/legal">Legal notice</Link></li>
              </ul>
            </div>
          </nav>
        </div>
      </footer>
    </div>
  );
}
