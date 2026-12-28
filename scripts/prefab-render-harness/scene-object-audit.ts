import type { Scene } from "@babylonjs/core/scene";
import type { Node } from "@babylonjs/core/node";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MESH_ROLES } from "../../packages/render/src/mesh-roles";

function row() {
  return {
    nodes: 0,
    meshes: 0,
    subMeshes: 0,
    thin: 0,
    active: 0,
    materials: new Set<number>(),
    draws: 0,
    activeVisits: 0,
    activeMs: 0,
    matrices: 0,
    matrixMs: 0,
    checks: 0,
    checkMs: 0,
    notifications: 0,
    observerMs: 0,
  };
}
type Row = ReturnType<typeof row>;

/**
 * Diagnostic only. After warmup, import /scene-object-audit.ts in the prefab
 * harness and call auditScene(window.__scene). Counts accumulate over frames.
 * Timings include probe overhead. Methods are shadowed only for this scene,
 * synchronously, so no instrumentation leaks into the benchmark.
 */
export function auditScene(
  scene: Scene,
  frames = 1,
  draw = () => scene.render(),
) {
  const rows = new Map<string, Row>();
  function of(kind: string) {
    if (!rows.has(kind)) rows.set(kind, row());
    return rows.get(kind)!;
  }
  const other = of("scene"),
    kinds = new Map<Node, Row>();
  const forNode = (node: Node) => kinds.get(node) ?? other;
  const restore: (() => void)[] = [];
  type Method = (this: object, ...args: unknown[]) => unknown;
  function wrap(
    target: object,
    key: string,
    call: (original: Method, args: unknown[]) => unknown,
  ) {
    const original = Reflect.get(target, key);
    if (typeof original !== "function") return;
    const own = Object.hasOwn(target, key);
    const hook = (...args: unknown[]) => call(original, args);
    Reflect.set(target, key, hook);
    restore.push(() => {
      if (Reflect.get(target, key) !== hook) return;
      if (own) Reflect.set(target, key, original);
      else Reflect.deleteProperty(target, key);
    });
  }
  function time(
    target: object,
    key: string,
    metric: "matrixMs" | "checkMs" | "activeMs" | "observerMs",
    count: "matrices" | "checks" | "activeVisits" | "notifications",
    owner?: Row,
  ) {
    wrap(target, key, (original, args) => {
      const group = owner ?? forNode(args[0] as Node);
      group[count]++;
      const start = performance.now();
      try {
        return original.apply(target, args);
      } finally {
        group[metric] += performance.now() - start;
      }
    });
  }
  let drawing = other;
  try {
    for (const node of scene.getNodes()) {
      const role = node.metadata?.role;
      const group = of(MESH_ROLES.includes(role) ? role : "unclassified");
      kinds.set(node, group);
      group.nodes++;
      time(node, "computeWorldMatrix", "matrixMs", "matrices", group);
    }
    for (const mesh of scene.meshes) {
      const group = forNode(mesh);
      group.meshes++;
      group.subMeshes += mesh.subMeshes?.length ?? 0;
      group.thin += (mesh as Mesh).thinInstanceCount ?? 0;
      for (const sub of mesh.subMeshes ?? []) {
        const material = sub.getMaterial(false);
        if (material) group.materials.add(material.uniqueId);
      }
      wrap(mesh, "_draw", (original, args) => {
        const previous = drawing;
        drawing = group;
        try {
          return original.apply(mesh, args);
        } finally {
          drawing = previous;
        }
      });
    }
    for (const material of scene.materials) {
      time(material, "isReadyForSubMesh", "checkMs", "checks");
      time(material, "isReady", "checkMs", "checks");
    }
    const seen = new Set<object>();
    for (const owner of [scene, ...kinds.keys(), ...scene.materials]) {
      for (const value of Object.values(owner)) {
        if (
          !value?.notifyObservers ||
          !value.hasObservers?.() ||
          seen.has(value)
        )
          continue;
        seen.add(value);
        time(
          value,
          "notifyObservers",
          "observerMs",
          "notifications",
          kinds.get(owner as Node),
        );
      }
    }
    time(scene, "_evaluateActiveMeshes", "activeMs", "activeVisits", other);
    time(scene, "_activeMesh", "activeMs", "activeVisits");
    const engine = scene.getEngine();
    wrap(engine, "_reportDrawCall", (original, args) => {
      drawing.draws += Number(args[0] ?? 1);
      return original.apply(engine, args);
    });
    for (let i = 0; i < frames; i++) draw();
    const active = scene.getActiveMeshes();
    for (let i = 0; i < active.length; i++) forNode(active.data[i]!).active++;
    return {
      frames,
      materials: scene.materials.length,
      roles: [...rows]
        .map(([role, r]) => ({ role, ...r, materials: r.materials.size }))
        .sort((a, b) => b.draws - a.draws || b.meshes - a.meshes),
    };
  } finally {
    for (const undo of restore.reverse()) undo();
  }
}
