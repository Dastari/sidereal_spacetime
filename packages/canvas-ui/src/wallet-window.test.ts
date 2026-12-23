import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { sampleWallet } from "./shop-gallery";
import { createWalletWindow, type WalletView } from "./wallet-window";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function words(
  patch: Partial<WalletView> = {},
  size: [number, number] = [1280, 720],
) {
  const f = kitFixture(...size);
  vi.stubGlobal("Image", class {});
  const close = vi.fn();
  const window = createWalletWindow(() => ({ ...sampleWallet(), ...patch }), {
    close,
  });
  const drawn: string[] = [];
  f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
  f.ui.draw = () => window.draw(f.ui);
  f.paint();
  return { text: drawn.join(" | "), window, close };
}
it("shows every kind of money and the latest changes", () => {
  const { text } = words();
  expect(text).toMatch(/4,310/);
  expect(text).toMatch(/185/);
  expect(text).toMatch(/620 earned in all/);
  expect(text).toMatch(/\+20 Chits/);
  expect(text).toMatch(/−85 Chits/);
  expect(text).toMatch(/Patrol flown/);
});
it("hides Lodestars from somebody who never had one", () => {
  expect(words().text).toMatch(/Lodestars/);
  expect(words({ lodestars: undefined }).text).not.toMatch(/Lodestar/);
});
it("says when a faction does not deal with the player", () => {
  const [chits] = sampleWallet().chits;
  expect(words({ chits: [{ ...chits!, atWar: true }] }).text).toMatch(/At war/);
});
it("guesses no amount while the wallet is not known, and fits a phone", () => {
  const { text } = words({ credits: undefined, changes: [] }, [320, 568]);
  expect(text).toMatch(/—/);
  expect(text).toMatch(/Nothing yet/);
});
it("closes", () => {
  const { window, close } = words();
  window.close();
  expect(close).toHaveBeenCalled();
});
