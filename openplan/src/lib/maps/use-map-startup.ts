"use client";

import { useMemo, useState } from "react";

/** A delay only shows retry. An explicit retry starts a new effect and retires the old map. */
export function useMapStartup() {
  const [attempt, setAttempt] = useState(0);
  const [cannotStart, setCannotStart] = useState(false);
  const [delayed, setDelayed] = useState(false);
  const startup = useMemo(() => ({ onCannotStart: setCannotStart, onDelayed: setDelayed }), []);
  function retry() {
    setCannotStart(false);
    setDelayed(false);
    setAttempt((value) => value + 1);
  }
  return { attempt, cannotStart, delayed, retry, startup };
}
