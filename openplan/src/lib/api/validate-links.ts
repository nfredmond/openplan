import type { createClient } from "@/lib/supabase/server";
import { dedupeLinks, readLinkedRecords } from "@/lib/api/link-changes";

// A target's `labelField` says which of title and name its row carries.
export type LinkTargetRow = {
  id: string;
  workspace_id: string;
  title?: string | null;
  name?: string | null;
};

type Target = { table: string; identitySelect: string; labelField: "title" | "name" };
type LinkInput = { linkType: string; linkedId: string; label?: string };

// The route schemas have checked linkType. Keep catalog order for reads and
// first occurrence order for writes. Only the create schemas accept a label.
export function linkValidator<T extends string>(
  options: readonly { value: T }[],
  targets: Record<T, Target>,
  reads: "single" | "batched"
) {
  type PreparedLink = { link_type: T; linked_id: string; label: string | null };

  return async function validateLinks(
    supabase: Awaited<ReturnType<typeof createClient>>,
    workspaceId: string,
    links: LinkInput[]
  ) {
    const unique = dedupeLinks(links);
    const labels = new Map<string, string | null>();

    for (const { value: linkType } of options) {
      const ids = unique.filter((link) => link.linkType === linkType).map((link) => link.linkedId);
      if (!ids.length) continue;

      const target = targets[linkType];
      const read = (batch: string[]) =>
        supabase.from(target.table).select(target.identitySelect).eq("workspace_id", workspaceId).in("id", batch);
      const { data, error } = reads === "batched" ? await readLinkedRecords(ids, read) : await read(ids);
      if (error) return { error, preparedLinks: null };

      const rows = (data ?? []) as unknown as LinkTargetRow[];
      if (rows.length !== ids.length) return { invalid: true, preparedLinks: null };

      for (const row of rows) {
        labels.set(`${linkType}:${row.id}`, row[target.labelField] ?? null);
      }
    }

    const preparedLinks = unique.map((link): PreparedLink => ({
      link_type: link.linkType as T,
      linked_id: link.linkedId,
      label: link.label?.trim() || labels.get(`${link.linkType}:${link.linkedId}`) || null,
    }));
    return { preparedLinks };
  };
}
