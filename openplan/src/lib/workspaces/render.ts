import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceContext } from "./current";

// Server components only. React discards both promises after this render.
// Actions, route handlers and explicit workspace checks use their own reads.
export const getRenderUser = cache(async () => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
});

export const getRenderWorkspace = cache((...args: Parameters<typeof loadWorkspaceContext>) => loadWorkspaceContext(...args));
