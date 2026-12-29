-- The signed-in list and history routes need only these fields. Token lookup,
-- issuance and acceptance already use the service role.
ALTER POLICY workspace_invitations_member_read ON public.workspace_invitations
  USING (EXISTS (
    SELECT FROM public.workspace_members wm
    WHERE wm.workspace_id = workspace_invitations.workspace_id
      AND wm.user_id = auth.uid() AND wm.role IN ('owner','admin')
  ));
REVOKE SELECT ON public.workspace_invitations FROM PUBLIC, anon, authenticated;
REVOKE SELECT (token_hash, token_prefix) ON public.workspace_invitations FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, workspace_id, email, role, status, expires_at, created_at,
              accepted_at, declined_at, revoked_at)
  ON public.workspace_invitations TO authenticated;
