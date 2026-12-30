type FrozenNode = { id?: string; parent_node_id?: string | null; node_kind?: string; requirement_key?: string | null; title?: string; body?: string | null };

export function PlanContentBranches({ nodes, applicableRequirementKeys }: { nodes: FrozenNode[]; applicableRequirementKeys: unknown }) {
  const applicableKeys = Array.isArray(applicableRequirementKeys)
    ? new Set(applicableRequirementKeys.filter((key): key is string => typeof key === "string"))
    : null;
  const byParent = Map.groupBy(nodes, (node) => node.parent_node_id || null);
  // Root policies and goals are authored content even when they have no checklist section.
  const roots = byParent.get(null)?.filter((node) => node.node_kind !== "section" ||
    (applicableKeys ? Boolean(node.requirement_key && applicableKeys.has(node.requirement_key)) : Boolean(node.body)));

  function renderBranches(branches: FrozenNode[] | undefined, depth = 0, ancestors = new Set<string>()): React.ReactNode {
    if (!branches || depth > 8) return null;
    const Heading = (["h3", "h4", "h5", "h6"] as const)[Math.min(depth, 3)];
    return branches.map((node, index) => {
      const id = node.id;
      if (id && ancestors.has(id)) return null;
      const children = id ? byParent.get(id) : undefined;
      return (
        <article key={id ?? index} className={depth ? "ml-4 mt-5 border-l pl-4" : ""}>
          <Heading className={depth === 0 ? "min-w-0 break-words [overflow-wrap:anywhere] text-2xl font-semibold" : "min-w-0 break-words [overflow-wrap:anywhere] text-xl font-semibold"}>
            {node.title ?? "Untitled plan content"}
          </Heading>
          {node.body ? <p className="mt-3 whitespace-pre-wrap text-reading leading-relaxed">{node.body}</p> : null}
          {id && children ? renderBranches(children, depth + 1, new Set(ancestors).add(id)) : null}
        </article>
      );
    });
  }

  return renderBranches(roots);
}
