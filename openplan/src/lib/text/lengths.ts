const KM_PER_MILE = 1.609344;

/** A length as US planners read it, with the metric figure after it: "1.2 mi (2.0 km)". */
export function formatMilesFirst(km: number): string {
  const figure = (value: number) => (value < 1 ? value.toFixed(2) : value.toFixed(1));
  return `${figure(km / KM_PER_MILE)} mi (${figure(km)} km)`;
}
