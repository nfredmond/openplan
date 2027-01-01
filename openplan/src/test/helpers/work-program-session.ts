import { vi } from "vitest";

// These panels start with a synthetic user. A real browser client would report
// an empty initial session in jsdom and withdraw the panel when CI sets its keys.
// The unsaved-work suite drives sign-out and account changes explicitly.
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
}));
