import { z } from "zod";

export const WORKSPACE_NAME_LIMIT = 120;
const NAME_LENGTH = `Enter a name of 1 to ${WORKSPACE_NAME_LIMIT} characters.`;

/**
 * A workspace's name, when it is created and when it is renamed. Each rule
 * names itself, so the refusal says what to change. A name must hold a letter
 * or a number: invisible characters alone would leave a blank name everywhere.
 */
export const workspaceNameSchema = z
  .string({ error: NAME_LENGTH })
  .trim()
  .min(1, NAME_LENGTH)
  .max(WORKSPACE_NAME_LIMIT, NAME_LENGTH)
  .regex(/[\p{L}\p{N}]/u, "Use at least one letter or number.")
  .regex(/^[^\p{Cc}\u2028\u2029]*$/u, "Put the name on one line, without tabs.");
