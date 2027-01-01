import { permanentRedirect } from "next/navigation";

// Keep old bookmarks useful without forwarding query strings to the homepage.
export function GET() {
  permanentRedirect("/#modules");
}
