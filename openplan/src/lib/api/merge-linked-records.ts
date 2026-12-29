// Project order comes first. Explicit rows override shared fields in place.
function mergeFor<Basis extends "plan_link" | "program_link">(basis: Basis) {
  return function merge<T extends { id: string }>(
    projectItems: T[],
    explicitItems: T[]
  ): Array<T & { linkBasis: "project" | Basis | "both" }> {
    const merged = new Map<string, T & { linkBasis: "project" | Basis | "both" }>();

    for (const item of projectItems) {
      merged.set(item.id, { ...item, linkBasis: "project" });
    }

    for (const item of explicitItems) {
      const current = merged.get(item.id);
      if (current) {
        merged.set(item.id, { ...current, ...item, linkBasis: "both" });
        continue;
      }
      merged.set(item.id, { ...item, linkBasis: basis });
    }

    return [...merged.values()];
  };
}

export const mergeArtifacts = mergeFor("plan_link");
export const mergeRecords = mergeFor("program_link");
