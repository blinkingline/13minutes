import { defineConfig } from "vite";

// Served from the domain root at https://13mins.geeb.us/
export default defineConfig({
  server: { proxy: { "/ws": { target: "http://127.0.0.1:8794", ws: true } } },
});
