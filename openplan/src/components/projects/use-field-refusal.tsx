"use client";

import { useState } from "react";

/**
 * A refusal that belongs to one field. The field is marked wrong, the reason
 * sits under it, and focus moves there, so nobody has to match a line under the
 * button to the box it means. `idOf` gives each field's element id.
 */
export function useFieldRefusal<Field extends string>(idOf: (field: Field) => string) {
  const [refused, setRefused] = useState<{ field: Field; message: string } | null>(null);
  const messageId = (field: Field) => `${idOf(field)}-refused`;

  return {
    refuse(field: Field, message: string) {
      setRefused({ field, message });
      document.getElementById(idOf(field))?.focus();
    },
    clear: () => setRefused(null),
    /** Put these on the field, after its id. The mark goes as soon as the person types there. */
    propsFor: (field: Field) =>
      refused?.field === field
        ? { "aria-invalid": true, "aria-describedby": messageId(field), onInput: () => setRefused(null) }
        : {},
    /** Render this under the field. */
    noteFor: (field: Field) =>
      refused?.field === field ? (
        <p id={messageId(field)} role="alert" className="text-xs text-destructive">
          {refused.message}
        </p>
      ) : null,
  };
}
