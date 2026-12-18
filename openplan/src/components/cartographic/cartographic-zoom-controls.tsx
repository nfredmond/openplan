"use client";

import { useCartographicMapControls } from "./cartographic-context";

export function CartographicZoomControls() {
  const { mapControls } = useCartographicMapControls();

  return (
    <section className="op-cart-zoom" aria-label="Map zoom">
      <button
        type="button"
        aria-label="Zoom in"
        disabled={!mapControls}
        onClick={() => mapControls?.zoomIn()}
      >
        ＋
      </button>
      <button
        type="button"
        aria-label="Zoom out"
        disabled={!mapControls}
        onClick={() => mapControls?.zoomOut()}
      >
        −
      </button>
    </section>
  );
}
