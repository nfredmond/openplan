import { redirect } from "next/navigation";
import { CartographicShell } from "@/components/cartographic/cartographic-shell";
import { getRenderUser } from "@/lib/workspaces/render";

export default async function AppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { supabase, user } = await getRenderUser();

  if (!user) {
    redirect("/sign-in");
  }

  // The shell gets this client and user, so the sign-in service is asked once.
  return <CartographicShell supabase={supabase} user={user}>{children}</CartographicShell>;
}
