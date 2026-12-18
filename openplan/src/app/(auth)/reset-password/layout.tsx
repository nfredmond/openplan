import type { Metadata } from "next";

/** The page is a client component, so its tab title is declared here. */
export const metadata: Metadata = { title: "New password" };

export default function ResetPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
