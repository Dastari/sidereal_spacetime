import { gameGateway } from "./public_game_gateway.mjs";
import { assetDelivery } from "./glb_delivery.mjs";
const root = process.env.SIDEREAL_PUBLIC_ROOT;
const target = process.env.SIDEREAL_PUBLIC_DATABASE_URL;
if (!root || !target)
  throw Error("Managed public delivery configuration required");
const gateway = gameGateway({
  ...JSON.parse(process.env.SIDEREAL_PUBLIC_POLICY),
  target,
});
export default {
  root,
  publicDir: false,
  appType: "spa",
  build: { outDir: root },
  preview: {
    allowedHosts: JSON.parse(process.env.SIDEREAL_PUBLIC_ALLOWED_HOSTS ?? "[]"),
    proxy: { "/v1": { target, ws: true, bypass: gateway.bypass } },
  },
  plugins: [
    {
      name: "exact-asset-delivery",
      configurePreviewServer(server) {
        server.middlewares.use(gateway.middleware);
        server.middlewares.use(assetDelivery(root));
      },
    },
  ],
};
