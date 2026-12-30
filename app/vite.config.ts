// Vite: utviklingsserver med automatisk oppdatering (HMR) for `mise run app:dev`
// (Tauri-vinduet laster siden herfra), og bygg av appen.
//
// I Tauri-appen går kallene til Garmin direkte via Tauri sin HTTP-plugin. Testene kjører
// siden i Chromium, der Garmin ikke tillater kall (CORS); der går kallene via proxyen
// under: siden spør /garmin/… på localhost, og Vite videresender.
//
// Miljøvariabler:
//   GG_GARMIN_URL  hvor /garmin videresendes (standard Garmin; testene bruker et falskt API)
import path from "node:path";
import { defineConfig } from "vite";

const GARMIN = process.env.GG_GARMIN_URL ?? "https://personal.connectapi.garmin.com";

export default defineConfig({
  root: import.meta.dirname,
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/garmin": {
        target: GARMIN,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/garmin/, ""),
        // Garmin avviser kall med Origin fra en nettside; send dem som fra et program.
        configure: (proxy) => proxy.on("proxyReq", (req) => { req.removeHeader("origin"); req.removeHeader("referer"); req.removeHeader("cookie"); }),
      },
    },
    watch: { ignored: ["**/src-tauri/target/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    outDir: path.join(import.meta.dirname, "..", "dist"),
    emptyOutDir: true,
    target: "es2022",
  },
});
