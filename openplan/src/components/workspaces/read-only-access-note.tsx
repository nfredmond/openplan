/**
 * The one line a read-only member sees where a page's write controls would be.
 * The page decides on the server with `canAccessWorkspaceAction`, the same
 * check its routes make, and leaves the controls out.
 */
export function ReadOnlyAccessNote() {
  return <p className="text-sm text-muted-foreground">Your role has read-only access.</p>;
}
