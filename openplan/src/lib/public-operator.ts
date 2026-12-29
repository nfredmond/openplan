/** Public text only. An installation can give a contact without naming an agency. */
export function publicOperator() {
  const name = process.env.OPENPLAN_OPERATOR_NAME?.trim();
  const contact = process.env.OPENPLAN_OPERATOR_CONTACT?.trim();
  return {
    name: name || (contact ? "The site operator" : "Nat Ford Planning"),
    contact: contact ? ` Contact the operator at ${contact}.` : "",
    customized: Boolean(name || contact),
  };
}
