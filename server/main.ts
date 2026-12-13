import { startServer } from "./index";
import { geebFromEnv } from "../src/vendor/geebkit/seats";
const port = Number(process.env.PORT ?? 8794);
const staticDir = process.env.STATIC_DIR ?? "dist";
const dataDir = process.env.DATA_DIR ?? "data";
startServer({ geeb: geebFromEnv(), port, staticDir, dataDir, host: process.env.HOST ?? "0.0.0.0" })
  .then((s) => console.log(`13 minutes listening on :${s.port}, serving ${staticDir}, saving games in ${dataDir}`));
