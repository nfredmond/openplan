import { render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import ExamplesEvidenceCatalogPage from "@/app/(public)/examples/page";

describe("ExamplesEvidenceCatalogPage", () => {
  it("positions examples as open-source proof anyone can verify, not a sales path", () => {
    render(<ExamplesEvidenceCatalogPage />);

    expect(
      screen.getByRole("heading", {
        level: 1, name: "Nevada County traffic screening",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Run details and sources" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "source counts" })).toHaveAttribute(
      "href", "https://github.com/nfredmond/openplan/blob/main/workers/aequilibrae_worker/data/validation/nevada_county_priority_counts.csv",
    );
    expect(screen.getByRole("link", { name: "published run record" })).toHaveAttribute(
      "href", "https://github.com/nfredmond/openplan/blob/main/openplan/src/lib/examples/nevada-county-2026-03-24.ts",
    );
    expect(screen.getByText(/do not establish accuracy elsewhere/i)).toBeInTheDocument();
    expect(screen.getByText(/The record describes that run only/i)).toBeInTheDocument();
    expect(screen.getByText(/caveats are quoted directly from the validation record/i)).toBeInTheDocument();
    expect(screen.getAllByText(/internal prototype only/i).length).toBeGreaterThan(0);
    // The prototype-only label is scoped to THE RUN it describes, not stated
    // as a verdict on the product.
    expect(screen.getByRole("heading", { level: 2, name: "Screening status for this run" })).toBeInTheDocument();
    expect(screen.queryByText("Current status")).not.toBeInTheDocument();
    expect(screen.getAllByText(/237\.62%/i).length).toBeGreaterThan(0);

    expect(screen.getByRole("link", { name: "Create your free workspace" })).toHaveAttribute(
      "href",
      "/sign-up",
    );
    for (const link of screen.getAllByRole("link", { name: /Ask a question/i })) {
      expect(link).toHaveAttribute("href", "/contact");
    }
  });

  it("carries no sales-era framing and never links a public visitor into the authed app shell", () => {
    render(<ExamplesEvidenceCatalogPage />);

    // The commercial-era copy this page used to carry. None of it may return.
    expect(document.body).not.toHaveTextContent(/buyer/i);
    expect(document.body).not.toHaveTextContent(/supervised/i);
    expect(document.body).not.toHaveTextContent(/service[- ]lane/i);
    expect(document.body).not.toHaveTextContent(/paid help/i);
    expect(document.body).not.toHaveTextContent(/vendor promise/i);
    expect(document.body).not.toHaveTextContent(/Command Center/i);
    expect(document.body).not.toHaveTextContent(/Guided demo/i);

    // Overclaim boundaries that predate the sales cleanup still hold.
    expect(document.body).not.toHaveTextContent(/validated forecast/i);
    expect(document.body).not.toHaveTextContent(/live run/i);

    // No link into an auth-gated route from a public page.
    for (const link of screen.getAllByRole("link")) {
      expect(link.getAttribute("href")).not.toMatch(/^\/command-center/);
    }
  });
});
