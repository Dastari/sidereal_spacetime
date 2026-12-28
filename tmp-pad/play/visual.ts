import { prefabById } from "@sidereal/content/prefabs";
import type { DbConnection } from "@sidereal/net";
import { buildRooms } from "@sidereal/sim/factory-build";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { openBuildLineService } from "../../apps/client/src/build-line";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import {drawNextStep} from "../../packages/canvas-ui/src/talk/next-step";
import { drawQuestTracker } from "../../packages/canvas-ui/src/talk/quest-tracker";
import { drawMarker,drawMarkerLines } from "../../packages/canvas-ui/src/edge-markers";
import { questLead } from "../../apps/client/src/quest-lead";
import { createQuests,targetOf } from "../../apps/client/src/quests";
const canvas=window.document.querySelector('canvas')!, ui=new CanvasUI(canvas);
const vi={fn:(f)=>f??(()=>{})};
const buttons = new Map();
const run=ui.button.bind(ui);
ui.button=(...args)=>{buttons.set(args[0],args[3]);return run(...args)};
function openIn(tool, group){
const outside={group,highestPlan:"S"}, smeltersElsewhere=0,prefabId="fed.s.wren-plan";
  const document = prefabById(prefabId)!,
    catalog = "ship-components-v1@4";
  const room = buildRooms(document, prefabComponentCatalogFor(catalog))[0]!;
  const [localX, localY] = [(room.x0 + room.x1) / 2, (room.y0 + room.y1) / 2];
  const layout = {
    bounds: { x0: 0, y0: 0, x1: 1, y1: 1 },
    pieces: [],
    walls: [],
    walkways: [],
    stores: [],
    machines: Array.from({ length: smeltersElsewhere }, (_, i) => ({
      ...{ id: "m" + i, facility: "smelter", size: "sm" },
      ...{ x: 0, y: 0, turns: 0 },
    })),
  };
  const rows: Record<string, unknown[]> = {
    ownInventoryState: [{ revision: 2n }],
    ownBuildingMetal:
      tool === "crate"
        ? []
        : [
            {
              deckId: "d",
              x: localX,
              y: localY,
              goodsJson: JSON.stringify({ "iron-ingot": 100 }),
            },
          ],
    ownCharacters: [
      {
        id: "c",
        shipId: "s",
        connected: true,
        localX: outside ? room.x0 - 100 : localX,
        localY,
      },
    ],
    ownHullPlans: outside
      ? [{ highestPlan: outside.highestPlan, canUseAboveS: true }]
      : [],
    ownConstructionLocation: [
      { characterId: "c", instanceId: "s", deckId: "d" },
    ],
    ownConstructionDecks: [{ id: "d", elevation: 0 }],
    ownConstructionInstances: [
      {
        id: "s",
        documentJson: JSON.stringify({ prefab: { document, catalog } }),
      },
    ],
    visibleFactoryLines: [
      {
        id: "s/far",
        instanceId: "s",
        deckId: "d",
        x: -500,
        y: 0,
        layoutJson: JSON.stringify(layout),
      },
    ],
  };
  const subscription = {
    onApplied: () => subscription,
    subscribe: () => ({ isActive: () => false }),
  };
  const submit = vi.fn(async () => {});
  const connection = {
    reducers: { buildFactoryLine: submit },
    isActive: true,
    subscriptionBuilder: () => subscription,
    db: new Proxy(
      {},
      {
        get: (_, name: string) => ({
          iter: () => rows[name] ?? [],
          onInsert() {},
          onUpdate() {},
          onDelete() {},
        }),
      },
    ),
  } as unknown as DbConnection;
  const zero = prefabToShipMetres(document)([0, 0]);
  const { display } = openBuildLineService(connection, vi.fn(), vi.fn(), {
    canvas,
    renderer: () => ({
      // Straight down, with the pointer in metres of the ship.
      cargoRay: (x, y) => ({
        origin: [y - zero[1], zero[0] - x, 10],
        direction: [0, 0, -1],
        floor: 0,
      }),
      planLine() {},
    }),
    blocked: () => false,
  });

ui.draw=()=>display.draw(ui);ui.paint();
if(!buttons.has("build-tool-"+tool))buttons.get('build-group-'+group)();ui.paint();
buttons.get('build-tool-'+tool)();ui.paint();
}
import {createMachineWindow} from "../../packages/canvas-ui/src/machines/machine-window";
import {stateSample} from "../../packages/canvas-ui/src/machines/gallery";
window.demo=(k)=>{
if(k>=4) {
const machine=createMachineWindow(ui,"m");
const {view,bench}=stateSample("idle");
const output={...view.output,count:k===4?1:8,item:k===4?{...view.output.item,id:"item:station-core",name:"Station core",freight:true}:view.output.item};
ui.draw=()=>machine.draw({x:22,y:40,w:915,h:490},{...view,output,exchange:true,crates:true},{...bench.actions,collect(){},toGrid(){},toExchange(){}});ui.paint();return;
}
if(k===1)return openIn("heavyFabricator","Small");
if(k===2)return openIn("largeHeavyFabricator","Large");
const station={stationId:"k",planId:"keystone",planRevision:3},spot={station,deck:-1,x:47,y:16};
const row={state:"active",questId:"first-job",leadsTo:"place:keystone.general",steps:[{text:"Leave your ship and follow the line to {person:keystone.general}",done:false}],giver:'keystone.general',startedMicros:0n,level:1,summary:"",name:"Your first job",music:"",endsMicros:0n,reward:{credits:200,chits:0,experience:50,items:[]}};
const quests=createQuests({connection:()=>({isActive:true,db:new Proxy({},{get:(_,id)=>({iter:()=>id==='ownQuests'?[row]:[]})})}),spot:()=>spot,guide:()=>true,setMusic(){},changed(){}}),next=questLead({spot,stations:[],target:targetOf(row.leadsTo)}).deck;
const marker={kind:"objective",distance:next.distance,waypoint:next.waypoint,label:next.label};
ui.draw=()=>{drawNextStep(ui,{x:ui.width-330,y:28,w:303,h:250},quests.followed(next.distance));drawMarker(ui,marker,340,180)};ui.paint();
}
