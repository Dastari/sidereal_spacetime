import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { shopKeeperLook } from "@sidereal/content/station-shop-keepers";
import { describe, expect, it, vi } from "vitest";
import { livingBody, type LivingBody } from "./body";
import { outfitCacheFor } from "./outfit-cache";
import { createPersonStock } from "./person-stock";
import { createStationPeople } from "./people";

function makeMockLiving(
  scene: Scene,
  finishes: { lit: PBRMaterial; glow: PBRMaterial },
  name: string,
): LivingBody {
  const stage = new TransformNode(`stage:${name}`, scene);
  const root = new TransformNode(`root:${name}`, scene);
  const model = new TransformNode(`model:${name}`, scene);
  const propR = new TransformNode("prop.R", scene);
  const propL = new TransformNode("prop.L", scene);
  const head = new TransformNode("head", scene);
  root.parent = stage;
  model.parent = root;
  propR.parent = root;
  propL.parent = root;
  head.parent = root;
  const mesh = CreateBox(`body:${name}`, {}, scene);
  mesh.parent = model;
  return livingBody(
    scene,
    stage,
    {
      crew: {
        root,
        model,
        joints: new Map([
          ["prop.R", propR],
          ["prop.L", propL],
          ["head", head],
        ]),
        face: {
          setLook: () => {},
          setMouth: () => {},
          setExpression: () => {},
          setTalking: () => {},
        },
        setJobGuide: () => {},
        update: () => {},
        play: () => {},
      } as never,
      body: [mesh],
      leave: () => {
        mesh.dispose();
      },
    },
    finishes,
  );
}

describe("createPersonStock", () => {
  it("parks, resets and reuses living bodies under a bounded LRU limit", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const finishes = {
      lit: new PBRMaterial("lit", scene),
      glow: new PBRMaterial("glow", scene),
    };
    const stock = createPersonStock({ maxLiving: 2, maxStill: 4 });
    try {
      const b1 = makeMockLiving(scene, finishes, "one");
      const b2 = makeMockLiving(scene, finishes, "two");
      const b3 = makeMockLiving(scene, finishes, "three");
      const room = new TransformNode("room-a", scene);
      b1.node.parent = room;

      expect(stock.parkLiving("look-a", b1)).toBe(true);
      expect(b1.node.parent).toBeNull();
      expect(b1.node.isEnabled()).toBe(false);
      expect(b1.crew.root.isEnabled()).toBe(false);

      expect(stock.parkLiving("look-b", b2)).toBe(true);
      // Parking a 3rd evicts and disposes the oldest (b1).
      expect(stock.parkLiving("look-c", b3)).toBe(true);
      expect(b1.node.isDisposed()).toBe(true);
      expect(stock.stats().livingEvictions).toBe(1);
      expect(stock.stats().parkedLiving).toBe(2);

      const taken = stock.takeLiving("look-b");
      expect(taken).toBe(b2);
      expect(b2.node.isEnabled()).toBe(true);
      expect(b2.crew.root.isEnabled()).toBe(true);
      expect(stock.stats().livingHits).toBe(1);
      expect(stock.stats().parkedLiving).toBe(1);

      b2.dispose();
      stock.dispose();
      expect(b3.node.isDisposed()).toBe(true);
    } finally {
      stock.dispose();
      finishes.lit.dispose();
      finishes.glow.dispose();
      engine.dispose();
    }
  });

  it("parks and reuses still nodes without growing meshes, textures or materials over 10 minutes of room cycling", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const stock = createPersonStock({ maxLiving: 8, maxStill: 16 });
    const sharedMat = new PBRMaterial("shared", scene);
    try {
      const makeStill = (key: string, idx: number) => {
        const node = new TransformNode(`still:${idx}`, scene);
        const mesh = CreateBox(`still-mesh:${idx}`, {}, scene);
        mesh.material = sharedMat;
        mesh.parent = node;
        return node;
      };

      const keys = Array.from({ length: 24 }, (_, i) => `outfit-${i}`);
      // Simulate 10 minutes of walking: 600 room transitions (1 per second),
      // each visiting 4 outfits and parking the previous room's still bodies.
      let created = 0;
      const active: { key: string; node: TransformNode }[] = [];
      let peakMeshes = 0;
      const baseTextures = scene.textures.length;
      const baseMaterials = scene.materials.length;

      for (let step = 0; step < 600; step++) {
        // Park previous room's people before the room unloads.
        while (active.length) {
          const prev = active.pop()!;
          stock.parkStill(prev.key, prev.node);
        }
        // Enter next room with 4 people from a cycling window of 12 outfits
        // plus occasional fresh outfits to exercise LRU eviction.
        for (let slot = 0; slot < 4; slot++) {
          const key = keys[(step + slot) % (step % 30 === 0 ? 24 : 12)]!;
          let node = stock.takeStill(key, `post:${step}:${slot}`);
          if (!node) {
            node = makeStill(key, created++);
          }
          expect(node.isEnabled()).toBe(true);
          expect(node.scaling.y).toBe(1);
          active.push({ key, node });
        }
        peakMeshes = Math.max(peakMeshes, scene.meshes.length);
      }

      // 4 active + at most 16 parked = <= 20 meshes even after 2,400 room visits!
      expect(peakMeshes).toBeLessThanOrEqual(20);
      expect(scene.textures.length).toBe(baseTextures);
      expect(scene.materials.length).toBe(baseMaterials);
      expect(stock.stats().stillHits).toBeGreaterThan(2000);
      expect(stock.stats().parkedStill).toBeLessThanOrEqual(16);

      // Outfit cache byte cap also stays bounded.
      const cache = outfitCacheFor(scene)!;
      expect(cache.stats().bytes).toBeLessThanOrEqual(cache.stats().maxBytes);

      for (const { node } of active) node.dispose();
      stock.dispose();
      expect(scene.meshes.length).toBe(0);
    } finally {
      stock.dispose();
      sharedMat.dispose();
      engine.dispose();
    }
  });

  it("returns sleeping living bodies to recycle instead of disposing them when the player moves away", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const finishes = {
      lit: new PBRMaterial("lit", scene),
      glow: new PBRMaterial("glow", scene),
    };
    const stock = createPersonStock({ maxLiving: 4, maxStill: 8 });
    const room = new TransformNode("room", scene);
    const still = new TransformNode("still", scene);
    still.parent = room;
    let built = 0;
    const look = shopKeeperLook({ id: "goods", planId: "keystone" }, "work");
    const people = createStationPeople(() => room);
    const recycleSpy = vi.fn();

    const remove = people.add({
      npc: {
        id: "npc-1",
        name: "Test",
        trade: "goods",
        manner: "bored",
        reaction: "friendly",
        look,
      } as never,
      still: () => still,
      wake: async () => {
        const reused = stock.takeLiving("npc-1");
        const body = reused ?? makeMockLiving(scene, finishes, `b-${++built}`);
        body.recycle = () => {
          recycleSpy();
          stock.parkLiving("npc-1", body);
        };
        return body;
      },
      room: "r1",
      deck: 0,
      at: [0, 0],
      front: [0, 1],
      post: {},
    });

    try {
      // Frame 1: player stands right next to npc-1 -> wakes up.
      people.update({
        deck: 0,
        people: [{ id: "player", at: [0, 1] }],
        visible: new Set(["r1"]),
        dt: 0.016,
        sharedMs: 1000,
        sold: new Set(),
      });
      await new Promise((r) => setTimeout(r, 0));
      expect(built).toBe(1);
      expect(people.body("npc-1")).toBeDefined();

      // Frame 2: player walks far away -> sleeps and recycles (not disposed!).
      people.update({
        deck: 0,
        people: [{ id: "player", at: [50, 50] }],
        visible: new Set(["r1"]),
        dt: 0.016,
        sharedMs: 2000,
        sold: new Set(),
      });
      expect(people.body("npc-1")).toBeUndefined();
      expect(recycleSpy).toHaveBeenCalledTimes(1);
      expect(stock.stats().parkedLiving).toBe(1);

      // Frame 3: player returns -> reuses parked living body without rebuilding!
      people.update({
        deck: 0,
        people: [{ id: "player", at: [0, 1] }],
        visible: new Set(["r1"]),
        dt: 0.016,
        sharedMs: 3000,
        sold: new Set(),
      });
      await new Promise((r) => setTimeout(r, 0));
      expect(built).toBe(1);
      expect(stock.stats().livingHits).toBe(1);
      expect(people.body("npc-1")?.node.isEnabled()).toBe(true);
    } finally {
      remove();
      people.dispose();
      stock.dispose();
      room.dispose();
      finishes.lit.dispose();
      finishes.glow.dispose();
      engine.dispose();
    }
  });
});
