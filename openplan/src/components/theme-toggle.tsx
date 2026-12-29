"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { useTheme } from "@/components/theme-provider";

/** The last row of the rail. It is a rail row like the links above it, so its icon and name line up with theirs. */
export function ThemeToggle() {
  const { resolvedTheme: theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // One-shot mount gate to avoid hydration mismatch on theme-dependent icon.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  const other = mounted && theme === "dark" ? "light" : "dark";
  const Icon = other === "light" ? Sun : Moon;

  return (
    <button
      type="button"
      className="op-cart-rail__btn"
      onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
      aria-label={`Theme: switch to ${other} mode`}
    >
      <Icon size={16} strokeWidth={1.8} />
      <span className="op-cart-rail__tip">Theme</span>
    </button>
  );
}
