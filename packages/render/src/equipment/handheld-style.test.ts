import { readFileSync } from "node:fs";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY, studyItemKey } from "@sidereal/content/crew-study";
import { CREW_ITEM_CATALOG, crewItem } from "@sidereal/content/crew-items";
import { SHOCK_COLOR } from "@sidereal/content/weapon-feel";
import { expect, test } from "vitest";
import { handheldStyle, handheldPalette } from "./handheld-style";
import { createVoxelItemVisual } from "./voxel-items";
import { studyItemPalette } from "../crew/voxel-held-item";

test("all ranged prop families keep authored geometry and enamel bands across both LODs", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const parent = new TransformNode("rack", scene);
  try {
    let count = 0;
    for (const item of Object.values(CREW_ITEM_CATALOG.items)) {
      if (
        !item.fx.projectile ||
        !["ballistic", "energy"].includes(item.category)
      )
        continue;
      const style = handheldStyle(item)!;
      expect(style, item.id).toBeDefined();
      if (style.family === "arc") continue; // The stun gun keeps the colours of its own model.
      const study = CREW_STUDY.items["item." + item.id.replaceAll("-", "_")];
      for (const lod of ["lod0", "lod1"] as const) {
        const file = study.files[lod];
        const source = new Uint8Array(
          readFileSync(
            new URL(
              "../../../../assets/runtime/crew/" +
                CREW_STUDY.revision +
                "/" +
                file.file,
              import.meta.url,
            ),
          ),
        );
        const visual = await createVoxelItemVisual(scene, parent, item.id, {
          study: true,
          source,
          lod,
        });
        const meshes = visual.root.getChildMeshes();
        expect(file).toMatchObject({
          tris: meshes.reduce((n, m) => n + m.getTotalIndices() / 3, 0),
        });
        const plate = meshes.find((m) =>
          m.material?.name.startsWith("slot:primary@"),
        );
        expect(plate, item.id + "/" + lod).toBeDefined();
        const material = plate!.material as PBRMaterial;
        expect(
          material.albedoColor.equalsWithEpsilon(
            Color3.FromHexString(style.shell).toLinearSpace(),
          ),
        ).toBe(true);
        expect(plate!.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(true);
        expect(plate!.isVerticesDataPresent(VertexBuffer.UVKind)).toBe(true);
        expect(material.albedoTexture?.name).toBe("handheld enamel bands");
        visual.setPalette({ suit_primary: "#24ac77" });
        expect(
          material.albedoColor.equalsWithEpsilon(
            Color3.FromHexString("#24ac77").toLinearSpace(),
          ),
        ).toBe(true);
        visual.dispose();
        expect(
          scene.textures.filter((t) => t.name === "handheld enamel bands"),
        ).toHaveLength(0);
      }
      count++;
    }
    expect(count).toBe(8);
  } finally {
    engine.dispose();
  }
});

test("explicit personal colours survive the style pass and unrelated tools keep their own palette", () => {
  const item = crewItem("beam-rifle");
  const look = { suit: "#2e3a51", light: "#4fe890" };
  expect(studyItemPalette(look, item)).toMatchObject({
    suit_primary: look.suit,
    emit: look.light,
    suit_secondary: handheldStyle(item)!.inset,
  });
  const authored = { emit: "#bcde7c" };
  expect(handheldPalette(crewItem("stun-gun"), authored)).toBe(authored);
  expect(handheldStyle(crewItem("stun-gun"))!.light).toBe(SHOCK_COLOR);
  expect(handheldPalette(crewItem("scanner"), authored)).toBe(authored);
});

test("an outfit colours only the shell and accents of a tool, and nothing of medical gear", () => {
  const look = {
    suit: "#7a2a40",
    trim: "#c7ccd6",
    accent: "#ff1050",
    insignia: "#ffd24a",
    light: "#ff5a70",
    visor: "#ff5a70",
  };
  for (const id of ["multi-tool", "utility-cutter", "stun-gun"]) {
    const own = studyItemPalette({}, crewItem(id)),
      worn = studyItemPalette(look, crewItem(id));
    expect(worn.suit_primary, id).toBe(look.suit);
    expect(worn.accent, id).toBe(look.insignia);
    for (const slot of [
      "suit_secondary",
      "dark",
      "metal",
      "glass",
      "visor",
      "emit",
      "emit_b",
    ])
      expect(worn[slot], `${id} ${slot}`).toBe(own[slot]);
  }
  // Anyone must know medical gear at a glance, whatever suit holds it.
  for (const id of ["medkit-ampoule", "medkit", "medkit-cuff", "medgun"]) {
    const worn = studyItemPalette(look, crewItem(id));
    expect(worn, id).toMatchObject({
      ...CREW_STUDY.items[studyItemKey(id)].palette,
    });
    expect(worn.suit_primary, id).toBe("#dcdad2");
  }
});
