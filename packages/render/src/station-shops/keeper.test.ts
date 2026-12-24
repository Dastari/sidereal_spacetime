import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { shopKeeperLook } from "@sidereal/content/station-shop-keepers";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { crewWardrobeItem } from "@sidereal/content/crew-wardrobe";
import { afterEach, expect, it, vi } from "vitest";
import { createShopKeepers } from "./keeper";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("dresses every shopkeeper in clothes that exist, the same ones each time", () => {
  for (const shop of STATION_SHOPS) {
    const look = shopKeeperLook(shop.id, shop.fitout);
    expect(shopKeeperLook(shop.id, shop.fitout)).toEqual(look);
    for (const id of Object.values(look.equippedComponents))
      expect(crewWardrobeItem(id), id).toBeDefined();
  }
});

function fitting() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.activeCamera = new FreeCamera("eye", new Vector3(0, 1, -5), scene);
  const bytes = (url: string) =>
    new Uint8Array(
      readFileSync(
        new URL(
          url.replace("/assets/", "../../../../assets/runtime/"),
          import.meta.url,
        ),
      ),
    );
  const load = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
  vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
    (root, file, ...rest) =>
      load(root, typeof file === "string" ? bytes(file) : file, ...rest),
  );
  vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
  const finishes = {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  };
  return { engine, scene, keepers: createShopKeepers(scene, finishes) };
}

it("leaves one still, dressed person of a few draws and no rig", async () => {
  const { engine, scene, keepers } = fitting();
  // It stops the page until the graphics card has drawn all it was given.
  const readBack = vi.spyOn(BaseTexture.prototype, "readPixels");
  const turn = setInterval(() => scene.render(), 5);
  try {
    const person = await keepers.stand("general", "bright");
    const meshes = person!.getChildMeshes();
    expect(meshes.length).toBeGreaterThan(0);
    expect(meshes.length).toBeLessThanOrEqual(5);
    expect(meshes.every((m) => !m.skeleton && m.layerMask !== 0)).toBe(true);
    const { min, max } = person!.getHierarchyBoundingVectors();
    expect(min.y).toBeGreaterThan(-0.05);
    expect(max.y).toBeGreaterThan(1.5);
    expect(max.y).toBeLessThan(2.1);
    expect(max.x - min.x).toBeLessThan(1);
    // Looks at the customer: the face is in front of the middle of the body.
    const face = meshes.find((m) => m.name === "shop-keeper:face")!;
    expect(face.getBoundingInfo().boundingBox.centerWorld.z).toBeGreaterThan(
      (min.z + max.z) / 2,
    );
    // Only what stands there is left.
    expect(scene.meshes.filter((m) => m.isVisible && m.isEnabled())).toEqual(
      meshes,
    );
    expect(readBack).not.toHaveBeenCalled();
    // A shop figure has the goods on, and no face.
    const figure = await keepers.wear([
      "wardrobe-study-eva-pilot-chest",
      "wardrobe-study-eva-pilot-helmet",
    ]);
    expect(
      figure!.getChildMeshes().some((m) => m.name === "shop-keeper:face"),
    ).toBe(false);
  } finally {
    clearInterval(turn);
    keepers.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 30_000);

it("stops quietly when the scene goes away while people are dressed", async () => {
  const { engine, scene, keepers } = fitting();
  const turn = setInterval(() => !scene.isDisposed && scene.render(), 5);
  try {
    const both = [
      keepers.stand("general", "bright"),
      keepers.stand("weapons", "dark"),
    ];
    await vi.waitFor(
      () =>
        expect(
          scene
            .getTransformNodeByName("shop-keeper-fitting")
            ?.getChildMeshes(false).length,
        ).toBeGreaterThan(0),
      { timeout: 20_000, interval: 1 },
    );
    keepers.dispose();
    scene.dispose();
    expect(await Promise.all(both)).toEqual([undefined, undefined]);
  } finally {
    clearInterval(turn);
    engine.dispose();
  }
}, 30_000);

it("wakes somebody up in a body that costs no more draws than the still one", async () => {
  const { engine, scene, keepers } = fitting();
  const turn = setInterval(() => scene.render(), 5);
  const shown = () =>
    scene.meshes.filter(
      (m) => m.isVisible && m.isEnabled() && m.layerMask !== 0,
    );
  try {
    const still = await keepers.stand("general", "bright");
    const few = shown().length;
    still!.setEnabled(false);
    const body = await keepers.wake(
      shopKeeperLook("general", "bright"),
      () => true,
    );
    expect(shown()).toHaveLength(few);
    expect(new Set(shown())).toEqual(new Set(body!.meshes));
    expect(body!.meshes.every((m) => m.skeleton)).toBe(true);
    // Nothing of the figure is left out: as many corners as the clothes have.
    const corners = (meshes: readonly { getTotalVertices(): number }[]) =>
      meshes.reduce((sum, m) => sum + m.getTotalVertices(), 0);
    expect(corners(body!.meshes)).toBe(
      corners(still!.getChildMeshes() as never),
    );

    // A hand goes over the counter to its top, never through it.
    const act = {
      ahead: 0,
      right: 0,
      yaw: 0,
      eyes: 0 as const,
      job: "rest" as "rest" | "lean",
      jobS: 0,
      mood: "neutral" as const,
    };
    const post = { counter: { topM: 0.9, gapM: 0.7 } };
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(1000 / 30);
    clearInterval(turn);
    const run = (frames: number) => {
      for (let i = 0; i < frames; i++) {
        act.ahead = Math.min(0.47, act.ahead + 0.014);
        body!.step(1 / 30, act, post);
        scene.render();
        const hand = body!.crew.joints
          .get("prop.R")!
          .computeWorldMatrix(true)
          .getTranslation();
        if (hand.z > 0.72) expect(hand.y).toBeGreaterThan(0.86);
      }
      return body!.crew.joints
        .get("prop.R")!
        .computeWorldMatrix(true)
        .getTranslation();
    };
    run(40);
    act.job = "lean";
    const on = run(40);
    expect(on.y).toBeCloseTo(0.945, 1);
    expect(on.z).toBeGreaterThan(0.72);
    act.job = "rest";
    expect(run(40).y).toBeLessThan(0.7);

    body!.dispose();
    expect(shown()).toEqual([]);
    expect(
      await keepers.wake(shopKeeperLook("general", "bright"), () => false),
    ).toBeUndefined();
    expect(shown()).toEqual([]);
  } finally {
    clearInterval(turn);
    keepers.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 30_000);

it("stands the right way round from the first picture on", async () => {
  const { engine, scene, keepers } = fitting();
  const turn = setInterval(() => scene.render(), 5);
  try {
    const body = (await keepers.wake(
      shopKeeperLook("general", "bright"),
      () => true,
    ))!;
    clearInterval(turn);
    // Its place in the shop, turned away from how it stood when it was dressed.
    const room = new TransformNode("room", scene);
    room.position.set(30, 0, -20);
    body.node.parent = room;
    body.node.rotation.y = Math.PI;
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(1000 / 30);
    const chest = (frames: number) => {
      for (let i = 0; i < frames; i++) {
        body.step(
          1 / 30,
          {
            ahead: 0,
            right: 0,
            yaw: 0,
            eyes: 0,
            job: "rest",
            jobS: 0,
            mood: "neutral",
          },
          {},
        );
        scene.render();
      }
      return Vector3.TransformNormal(
        new Vector3(0, 0, 1),
        body.crew.joints.get("chest")!.computeWorldMatrix(true),
      ).normalize();
    };
    const first = chest(1);
    expect(Vector3.Dot(first, chest(40))).toBeGreaterThan(0.95);
  } finally {
    clearInterval(turn);
    keepers.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 30_000);

it("steps back from the counter without turning round", async () => {
  const { engine, scene, keepers } = fitting();
  const turn = setInterval(() => scene.render(), 5);
  try {
    const body = (await keepers.wake(
      shopKeeperLook("weapons", "bright"),
      () => true,
    ))!;
    clearInterval(turn);
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(1000 / 30);
    let was: Vector3 | undefined,
      fastest = 0;
    for (let i = 0; i < 300; i++) {
      // At the counter, back to the post with the tablet, and up to it again.
      const s = (i / 30) % 5,
        ahead = s < 2 ? 0.47 : Math.max(0, 0.47 - (s - 2) * 0.5);
      body.step(
        1 / 30,
        {
          ahead: s > 4 ? (s - 4) * 0.47 : ahead,
          right: 0,
          yaw: 0,
          eyes: 0,
          job: s < 2 ? "lean" : "tablet",
          jobS: s,
          mood: "neutral",
          look: { ahead: 4, right: 0.5 },
        },
        { counter: { topM: 0.9, gapM: 0.7 } },
      );
      scene.render();
      const now = Vector3.TransformNormal(
        new Vector3(0, 0, -1),
        body.crew.joints.get("head")!.computeWorldMatrix(true),
      ).normalize();
      // The first pictures set it down.
      if (was && i > 3)
        fastest = Math.max(
          fastest,
          Math.acos(Math.min(1, Vector3.Dot(was, now))) * 30,
        );
      was = now;
    }
    // Radians a second; it was 23 while the hips led the way.
    expect(fastest).toBeLessThan(6);
  } finally {
    clearInterval(turn);
    keepers.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 30_000);

it("sits still and awake on the same seat, with a tablet before the chest", async () => {
  const { engine, scene, keepers } = fitting();
  const turn = setInterval(() => scene.render(), 5);
  const seat = { kind: "bench" as const, height: 0.304, behind: -0.2 },
    look = shopKeeperLook("general", "bright");
  try {
    const face = (name: string, meshes: readonly AbstractMesh[]) => {
      const mesh = meshes.find((m) => m.name === name)!;
      mesh.computeWorldMatrix(true);
      return mesh.getBoundingInfo().boundingBox.centerWorld.clone();
    };
    const stands = (await keepers.pose("post", look))!,
      sits = (await keepers.pose("post", look, seat))!;
    const [up, down] = [stands, sits].map((node) =>
      face("shop-keeper:face", node.getChildMeshes()),
    ) as [Vector3, Vector3];
    expect(up.y - down.y).toBeGreaterThan(0.1);
    // The knees go to the front, and the feet stay on the floor.
    const { min } = sits.getHierarchyBoundingVectors();
    expect(min.y).toBeGreaterThan(-0.05);
    expect(min.y).toBeLessThan(0.08);

    const body = (await keepers.wake(look, () => true))!;
    clearInterval(turn);
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(1000 / 30);
    const act = {
      ahead: 0,
      right: 0,
      yaw: 0,
      eyes: 0 as const,
      job: "rest" as "rest" | "tablet",
      jobS: 0,
      mood: "neutral" as const,
    };
    const run = (frames: number) => {
      for (let i = 0; i < frames; i++) {
        body.step(1 / 30, act, { seat });
        scene.render();
      }
      const at = (joint: "head" | "prop.L" | "hand.R") =>
        body.crew.joints
          .get(joint)!
          .computeWorldMatrix(true)
          .getTranslation()
          .clone();
      return { head: at("head"), left: at("prop.L"), right: at("hand.R") };
    };
    const calm = run(3);
    // Nobody jumps when the moving body takes over.
    expect(Math.abs(run(40).head.y - calm.head.y)).toBeLessThan(0.03);
    expect(Math.abs(calm.head.z - down.z)).toBeLessThan(0.3);
    const lap = run(1).left.y;
    act.job = "tablet";
    const reads = run(40);
    expect(reads.left.y - lap).toBeGreaterThan(0.1);
    expect(reads.left.y).toBeLessThan(reads.head.y);
    expect(reads.left.z).toBeGreaterThan(reads.head.z + 0.1);
    expect([body.node.position.x, body.crew.root.position.z]).toEqual([0, 0]);
    body.dispose();
  } finally {
    clearInterval(turn);
    keepers.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 30_000);
