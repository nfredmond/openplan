"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { PUBLISHED_COUNT_MAP as example } from "@/lib/examples/published-ceiling";

export function CountMap() {
  const [selected, setSelected] = useState(0);
  const active = example.stations[selected];

  return (
    <figure aria-labelledby="count-map-title" className="count-map">
      <div className="count-map-plot" role="group" aria-label="Caltrans count locations" aria-describedby="count-map-hint">
        <Image src={example.image} alt="" width={1600} height={1200} unoptimized preload />
        <span className="count-map-town" aria-hidden="true">{example.place}</span>
        <span className="count-map-route" style={{ left: "14%", top: "59%" }} aria-hidden="true">20</span>
        <span className="count-map-route" style={{ left: "46%", top: "88%" }} aria-hidden="true">49</span>
        <span className="count-map-route" style={{ left: "61%", top: "69%" }} aria-hidden="true">174</span>
        <div className="count-map-readout" aria-live="polite" aria-atomic="true">
          <p className="count-map-site">{active.station}</p>
          <p><strong>{active.observed}</strong> <span className="whitespace-nowrap">vehicles per day</span></p>
        </div>
        {example.stations.map((point, index) => (
          <button
            key={point.station}
            type="button"
            aria-label={point.station}
            aria-pressed={selected === index}
            className="count-map-marker"
            style={{ left: point.x + "%", top: point.y + "%" }}
            onClick={() => setSelected(index)}
          />
        ))}
      </div>
      <figcaption>
        <div>
          <h2 id="count-map-title">{example.title}</h2>
          <p id="count-map-hint">Select a site for 2023 average daily traffic from Caltrans. Four of five sites are shown.</p>
        </div>
        <Link href="/examples" className="public-text-link">
          View the study <ArrowRight aria-hidden="true" size={16} />
        </Link>
      </figcaption>
    </figure>
  );
}
