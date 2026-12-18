import type { prefabShipOf } from "./prefab-objects";

// The list is a hint for the pilot. The server checks the current socket,
// power and pilot lease independently for each request.
export function helmMountIds(binding: ReturnType<typeof prefabShipOf>) {
  if (!binding) return [];
  return binding.doc.mounts
    .filter(
      (m) =>
        m.attach === "top" &&
        binding.catalog.get(m.component)?.category === "weapon",
    )
    .map((m) => m.id);
}
