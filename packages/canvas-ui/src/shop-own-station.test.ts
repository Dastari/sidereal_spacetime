import { expect, test } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createOwnStationPage } from "./shop-own-station";
import { freeStationPlace } from "@sidereal/sim/own-station";

test("the proposed anchor clears the ship marker on the opening map", () => {
  const ship = { x: 0, y: 0, name: "Your ship" };
  const blocks = [{ ...ship, radiusM: 100 }];
  const at = freeStationPlace(ship, blocks)!;
  for (const [w,h] of [[940,520],[460,460]] as const) {
    const {ui, paint} = kitFixture(w,h);
    const page = createOwnStationPage(ui);
    const rings:number[] = [];
    ui.ctx.arc = (_x, _y, radius) => rings.push(radius);
    ui.draw=()=>page.drawPlace({x:0,y:0,w,h},{ship,blocks},{pending:false});
    paint();
    // The first two circles are the permitted range and the ship exclusion.
    const distance = Math.hypot(at.x,at.y) * rings[1]! / blocks[0]!.radiusM;
    expect(distance).toBeGreaterThan(30);
  }
});
