import { afterEach, describe, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import {
  createForm,
  layoutFields,
  type FormFailure,
  type FormOptions,
} from "./form";
import { drawNumberField } from "./number-fields";
import { drawTextField } from "./text-fields";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Order {
  name: string;
  count: number | null;
}
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
/** A promise the test settles by hand. */
function gate<T>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((done) => (open = done));
  return { promise, open };
}
function mount(extra: Partial<FormOptions<Order>> = {}) {
  const f = kitFixture();
  const submit = vi.fn<FormOptions<Order>["submit"]>();
  const form = createForm<Order>(f.ui, "order", {
    initial: { name: "Wren", count: 4 },
    labels: { name: "Ship name", count: "Berths" },
    validate: (v) => ({
      name: v.name.trim().length < 3 ? "Use at least 3 characters" : undefined,
      count: v.count === null ? "Enter a number" : undefined,
    }),
    submit,
    saved: "Saved",
    ...extra,
  });
  f.ui.draw = () => {
    f.ui.modal = true;
    const r = { x: 20, w: 400 };
    let y = 20;
    y += form.drawSummary({ ...r, y });
    y += drawTextField(
      f.ui,
      form.id("name"),
      { ...r, y },
      {
        label: "Ship name",
        ...form.field("name"),
      },
    );
    y += drawNumberField(
      f.ui,
      form.id("count"),
      { ...r, y },
      {
        label: "Berths",
        clearable: true,
        ...form.field("count"),
      },
    );
    form.drawActions({ ...r, y }, { submit: "Save", reset: "Undo changes" });
  };
  f.paint();
  const type = (id: string, text: string) => {
    f.click(id);
    f.key("a", { ctrlKey: true, code: "KeyA" });
    if (text) f.type(text);
    else f.key("Backspace");
  };
  return { ...f, form, submit, retype: type };
}
const error = (f: ReturnType<typeof mount>, id: string) =>
  f.find(id).a11y?.description;

describe("form", () => {
  it("tracks changes and undoes them", () => {
    const f = mount();
    expect(f.form.dirty()).toEqual([]);
    expect(f.find("order-submit").disabled).toBe(true);
    f.retype("order-name", "Heron");
    expect(f.form.dirty()).toEqual(["name"]);
    expect(f.find("order-submit").disabled).toBeFalsy();
    f.click("Undo changes");
    expect(f.form.values()).toEqual({ name: "Wren", count: 4 });
    f.retype("order-name", "Heron");
    f.retype("order-name", "Wren");
    expect(f.form.dirty()).toEqual([]);
  });

  it("stays quiet while typing, then follows the text once focus has left", () => {
    const f = mount();
    f.retype("order-name", "Wr");
    expect(error(f, "order-name")).toBeUndefined();
    f.click("order-count");
    expect(error(f, "order-name")).toBe("Use at least 3 characters");
    f.click("order-name");
    f.key("End");
    f.type("e");
    expect(error(f, "order-name")).toBeUndefined();
  });

  it("goes to the first error, lists them all, and links to each", () => {
    const f = mount();
    f.retype("order-count", "");
    f.retype("order-name", "W");
    f.click("Save");
    f.paint();
    expect(f.submit).not.toHaveBeenCalled();
    expect(f.ui.focus).toBe("order-name");
    expect(f.has("order-summary-1")).toBe(true);
    f.click("order-summary-1");
    expect(f.ui.focus).toBe("order-count");
    f.type("6");
    f.click("order-name");
    f.key("End");
    f.type("ren");
    expect(f.has("order-summary-0")).toBe(false);
  });

  it("submits with Enter, blocks a second submit, and keeps the new values", async () => {
    const answer = gate<void>();
    const f = mount();
    f.submit.mockReturnValue(answer.promise);
    f.retype("order-name", "Heron");
    f.key("Enter");
    f.key("Enter");
    f.click("order-submit");
    expect(f.submit).toHaveBeenCalledTimes(1);
    expect(f.submit).toHaveBeenCalledWith({ name: "Heron", count: 4 });
    expect(f.find("order-name").disabled).toBe(true);
    answer.open();
    await flush();
    f.paint();
    expect(f.form.status()).toBe("saved");
    expect(f.form.dirty()).toEqual([]);
    expect(f.find("order-name").disabled).toBeFalsy();
  });

  it("puts a refusal on its field until that field changes", async () => {
    const refusal: FormFailure<Order> = {
      message: "The yard refused the name",
      errors: { name: "Already registered" },
    };
    const f = mount({ submit: () => Promise.resolve(refusal) });
    f.retype("order-name", "Heron");
    f.key("Enter");
    await flush();
    f.paint();
    expect(f.form.status()).toBe("failed");
    expect(f.form.values().name).toBe("Heron");
    expect(error(f, "order-name")).toBe("Already registered");
    f.key("End");
    f.type("s");
    expect(error(f, "order-name")).toBeUndefined();
  });

  it("survives a submit that throws and lets it be sent again", async () => {
    let calls = 0;
    const f = mount({
      submit: () => {
        if (!calls++) throw new Error("offline");
      },
    });
    f.retype("order-name", "Heron");
    f.key("Enter");
    await flush();
    f.paint();
    expect(f.form.status()).toBe("failed");
    f.click("Save");
    await flush();
    expect(f.form.status()).toBe("saved");
  });

  it("asks the server about a changed field once, and drops a late answer", async () => {
    const asked: string[] = [];
    const first = gate<string | undefined>();
    const f = mount({
      check: {
        name: (value) => {
          asked.push(value);
          return value === "Heron"
            ? first.promise
            : Promise.resolve(value === "Osprey" ? "Taken" : undefined);
        },
      },
    });
    f.click("order-name");
    f.click("order-count");
    await flush();
    expect(asked).toEqual([]);
    f.retype("order-name", "Heron");
    f.click("order-count");
    await flush();
    expect(asked).toEqual(["Heron"]);
    f.retype("order-name", "Osprey");
    f.click("order-count");
    await flush();
    first.open("Late answer");
    await flush();
    f.paint();
    expect(error(f, "order-name")).toBe("Taken");
    f.click("Save");
    await flush();
    expect(asked).toEqual(["Heron", "Osprey"]);
    expect(f.submit).not.toHaveBeenCalled();
  });

  it("waits for a check before it submits", async () => {
    const answer = gate<string | undefined>();
    const f = mount({ check: { name: () => answer.promise } });
    f.retype("order-name", "Heron");
    f.key("Enter");
    await flush();
    expect(f.form.status()).toBe("checking");
    expect(f.submit).not.toHaveBeenCalled();
    answer.open(undefined);
    await flush();
    expect(f.submit).toHaveBeenCalledTimes(1);
  });

  it("checks a value that changes while an earlier check is running", async () => {
    const first = gate<string | undefined>();
    const f = mount({
      check: {
        name: (value) =>
          value === "Heron" ? first.promise : Promise.resolve("Taken"),
      },
    });
    f.retype("order-name", "Heron");
    f.key("Enter");
    await flush();
    f.type("s");
    first.open(undefined);
    await flush();
    f.paint();
    expect(f.submit).not.toHaveBeenCalled();
    expect(error(f, "order-name")).toBe("Taken");
  });

  it("does not submit when a check gets no answer, and asks again next time", async () => {
    let online = false;
    const f = mount({
      check: {
        name: () =>
          online
            ? Promise.resolve(undefined)
            : Promise.reject(new Error("offline")),
      },
    });
    f.retype("order-name", "Heron");
    f.key("Enter");
    await flush();
    f.paint();
    expect(f.form.status()).toBe("failed");
    expect(f.submit).not.toHaveBeenCalled();
    online = true;
    f.click("Save");
    await flush();
    expect(f.submit).toHaveBeenCalledTimes(1);
  });

  it("takes new server values without losing what is being typed", () => {
    const f = mount();
    f.retype("order-name", "Heron");
    f.form.sync({ name: "Kite", count: 9 });
    f.paint();
    expect(f.form.values()).toEqual({ name: "Heron", count: 9 });
    expect(f.form.dirty()).toEqual(["name"]);
    f.click("Undo changes");
    expect(f.form.values()).toEqual({ name: "Kite", count: 9 });
  });
});

it("lays fields in columns and drops to one when narrow", () => {
  const seen: number[][] = [];
  const cell = (h: number) => (r: { x: number; y: number; w: number }) => {
    seen.push([r.x, r.y, r.w]);
    return h;
  };
  const items = [cell(40), cell(60), [cell(40), 2] as const];
  expect(layoutFields({ x: 0, y: 0, w: 416 }, items, 200, 16, 10)).toBe(110);
  expect(seen).toEqual([
    [0, 0, 200],
    [216, 0, 200],
    [0, 70, 416],
  ]);
  seen.length = 0;
  expect(layoutFields({ x: 0, y: 0, w: 300 }, items, 200, 16, 10)).toBe(160);
  expect(seen.every(([x, , w]) => x === 0 && w === 300)).toBe(true);
});
