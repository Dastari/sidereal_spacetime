import { useEffect, useRef, useState } from "react";
import { RotateCcw, ScanFace, Shirt } from "lucide-react";
import {
  CHARACTER_EQUIPMENT_SLOTS,
  CHARACTER_COMPONENTS,
  CHARACTER_COMPONENT_SETS,
  CHARACTER_HAIR_STYLES,
} from "@sidereal/content/character-components";
import {
  CHARACTER_FACE_VARIANTS,
  CHARACTER_EXPRESSIONS,
  CHARACTER_FACE_DETAILS,
  CHARACTER_FACIAL_HAIR,
} from "@sidereal/content/appearance";
import { CREW_WARDROBE } from "@sidereal/content/crew-wardrobe";
import {
  CREW_OUTFITS,
  resolveCrewAppearance,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import { createCharacterPreview } from "@sidereal/render/character-preview";

const options = CHARACTER_EQUIPMENT_SLOTS.map((slot) => ({
  slot,
  parts: [
    ...CHARACTER_COMPONENTS.filter((i) => i.slot === slot).map((i) => ({
      id: i.id,
      name:
        CREW_OUTFITS[i.archetype as keyof typeof CREW_OUTFITS]?.name ?? i.name,
      detail: i.name,
    })),
    ...CREW_WARDROBE.filter((i) => i.slot === slot).map((i) => ({
      name: i.name,
      id: "wardrobe-" + i.id,
      detail: i.name,
    })),
  ],
}));
function label(value: string) {
  return value.replace(/^hair\.|^[mf]_/, "").replaceAll("_", " ");
}
export default function CrewStudio({
  look,
  change,
}: {
  look: CrewAppearance;
  change: (look: CrewAppearance) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const preview = useRef<ReturnType<typeof createCharacterPreview> | null>(
    null,
  );
  const [face, setFace] = useState(false);
  const [message, setMessage] = useState("Loading crew…");
  useEffect(() => {
    const host = mount.current!;
    let view: ReturnType<typeof createCharacterPreview>;
    try {
      view = createCharacterPreview({ width: 620, height: 840, loadout: true });
    } catch {
      setMessage("WebGL preview unavailable.");
      return;
    }
    preview.current = view;
    host.appendChild(view.canvas);
    let frame = 0;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let painted = false;
    const tick = (t: number) => {
      if (view.status === "error") {
        setMessage(view.error ?? "Unable to open crew.");
        return;
      }
      if (view.render(t / 1000, reduced.matches) && !painted) {
        setMessage("");
        painted = true;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      preview.current = null;
      view.canvas.remove();
      view.dispose();
    };
  }, []);
  useEffect(() => {
    preview.current?.setAppearance(look.outfit ?? "captain", {
      ...look,
      equippedComponents:
        look.equippedComponents ??
        CHARACTER_COMPONENT_SETS[look.outfit ?? "captain"],
      civilianBase: true,
    });
  }, [look]);
  useEffect(() => {
    preview.current?.focusFace(face);
  }, [face]);
  const resolved = resolveCrewAppearance(look);
  const update = (delta: CrewAppearance) => change({ ...look, ...delta });
  const features = [
    [
      "faceVariant",
      "Face",
      CHARACTER_FACE_VARIANTS.filter((v) =>
        v.startsWith(resolved.bodyType[0] + "_"),
      ),
    ],
    ["expression", "Expression", CHARACTER_EXPRESSIONS],
    ["hairStyle", "Hair", CHARACTER_HAIR_STYLES],
    ["facialHair", "Facial hair", CHARACTER_FACIAL_HAIR],
    ["faceDetail", "Markings", CHARACTER_FACE_DETAILS],
  ] as const;
  return (
    <>
      <div className="wb-portrait">
        <div
          className="wb-portrait-view"
          ref={mount}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              preview.current?.rotate(e.movementX * 0.014);
          }}
        />
        {message && <div role="status">{message}</div>}
        <div className="wb-row">
          <button aria-pressed={face} onClick={() => setFace(!face)}>
            <ScanFace />
            {face ? "Full body" : "Face"}
          </button>
          <button onClick={() => preview.current?.rotate(-Math.PI / 2)}>
            Turn left
          </button>
          <button onClick={() => preview.current?.setRotation(0)}>
            <RotateCcw />
            Front
          </button>
          <button onClick={() => preview.current?.rotate(Math.PI / 2)}>
            Turn right
          </button>
        </div>
      </div>
      <div className="wb-properties">
        <h3>
          <Shirt />
          Wardrobe
        </h3>
        <label>
          Loadout
          <select
            value={resolved.outfit}
            onChange={(e) => {
              const outfit = e.target.value as CrewAppearance["outfit"];
              update({
                outfit,
                equippedComponents: CHARACTER_COMPONENT_SETS[e.target.value],
              });
            }}
          >
            {Object.entries(CREW_OUTFITS).map(([id, p]) => (
              <option key={id} value={id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <div className="wb-pairs">
          {options.map(({ slot, parts }) => (
            <label key={slot}>
              {slot === "helmet" ? "Headgear" : slot}
              <select
                title={
                  parts.find(
                    (part) => part.id === resolved.equippedComponents[slot],
                  )?.detail
                }
                value={resolved.equippedComponents[slot] ?? ""}
                onChange={(e) => {
                  const next = { ...resolved.equippedComponents };
                  if (e.target.value) next[slot] = e.target.value;
                  else delete next[slot];
                  update({ equippedComponents: next });
                }}
              >
                <option value="">None</option>
                {parts.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <h3>
          <ScanFace />
          Appearance
        </h3>
        <button
          onClick={() => {
            const next = { ...resolved.equippedComponents };
            delete next.helmet;
            delete next.visor;
            update({ equippedComponents: next });
            setFace(true);
          }}
        >
          Remove headgear
        </button>
        <div className="wb-pairs">
          <label>
            Body
            <select
              value={resolved.bodyType}
              onChange={(e) =>
                update({
                  bodyType: e.target.value === "female" ? "female" : "male",
                  faceVariant: undefined,
                })
              }
            >
              <option value="male">Male</option>
              <option value="female">Female</option>
            </select>
          </label>
          {features.map(([key, name, list]) => (
            <label key={key}>
              {name}
              <select
                value={resolved[key]}
                onChange={(e) => update({ [key]: e.target.value })}
              >
                {list.map((v) => (
                  <option key={v} value={v}>
                    {label(v)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {(["skin", "hair", "eyes", "suit", "accent", "trim"] as const).map(
            (key) => (
              <label key={key}>
                {key} colour
                <input
                  type="color"
                  value={resolved[key]}
                  onChange={(e) => update({ [key]: e.target.value })}
                />
              </label>
            ),
          )}
        </div>
      </div>
    </>
  );
}
