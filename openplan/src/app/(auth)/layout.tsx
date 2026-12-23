import Link from "next/link";
import { OpenPlanWordmark } from "@/components/openplan-wordmark";

export default function AuthLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <OpenPlanWordmark />
          <Link href="/contact" className="py-2 text-sm font-semibold hover:underline">Contact</Link>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-[36rem] px-4 py-6 sm:px-6 sm:py-12">
        {children}
      </main>
    </div>
  );
}
