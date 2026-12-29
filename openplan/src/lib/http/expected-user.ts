/**
 * Says who a save was made by, so it is refused once a different person has signed in on that browser. It is
 * compared with the session and grants nothing. It stays out of the saved content.
 */
const EXPECTED_USER_HEADER = "x-openplan-expected-user";
export const expectedUserHeader = (userId: string | null | undefined): Record<string, string> => (userId ? { [EXPECTED_USER_HEADER]: userId } : {});

export const SIGNED_IN_AS_ANOTHER = {
  code: "signed_in_as_another",
  error: "Someone else is now signed in on this browser, so this was refused. Sign in as the person who made it, then try again.",
};
/** True when the request names a person other than the one signed in. One that names nobody, as a page opened before this check does, is left to the session. */
export function signedInAsAnother(headers: Headers, userId: string): boolean {
  const expected = headers.get(EXPECTED_USER_HEADER);
  return expected !== null && expected !== userId;
}
