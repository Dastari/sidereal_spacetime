/** Run the same jobs concentrated around one port or shared among distant ports.
 * The first walkers at each station exchange fire while everyone else moves.
 * Each port has its own fight, never a target on a different station. */
export function trafficPlan(scene: string, count: number) {
  if (scene !== "port" && scene !== "routes") return;
  if (![20, 40, 50, 60, 100, 200].includes(count))
    throw Error("Traffic needs at least 20 players");
  const pilots = count / 5;
  const walkers = count - pilots;
  const fighters = count / 10;
  const ports =
    scene === "port" ? 1 : Math.min(5, Math.max(2, Math.floor(fighters / 2)));
  const sites = Array.from({ length: ports }, (_, i) => {
    const start = Math.floor((i * walkers) / ports);
    const end = Math.floor(((i + 1) * walkers) / ports);
    // With 20 people and two ports keep both shooters together.
    const shooting =
      fighters === 2
        ? i === 0
          ? 2
          : 0
        : Math.floor(((i + 1) * fighters) / ports) -
          Math.floor((i * fighters) / ports);
    return {
      id: "keystone-test-" + i,
      x: 50000 + i * 8000,
      y: 50000,
      start,
      end,
      shooting,
    };
  });
  // Parallel approaches outside the Wharf, clear of the station and each other.
  const positions = Array.from({ length: pilots }, (_, i) => {
    const site = sites[i % ports]!;
    const slot = Math.floor(i / ports);
    return [
      site.x + ((slot % 8) - 3.5) * 45,
      site.y + 90 + Math.floor(slot / 8) * 45,
    ];
  });
  return { sites, walkers, pilots, fighters, positions };
}
