// Vite: utviklingsserver med automatisk oppdatering (HMR) og bygg av appen.
//
//   mise run dev       http://127.0.0.1:5173 i vanlig nettleser
//   mise run app:dev   samme side i Tauri-vinduet
//
// Garmin tillater ikke kall fra nettsider (CORS). I utvikling går kallene derfor via
// proxyen under: nettleseren spør /garmin/… på localhost, og Vite videresender til Garmin.
// I Tauri-appen går kallene direkte via Tauri sin HTTP-plugin (se src/core/http.ts).
//
// Miljøvariabler:
//   GG_GARMIN_URL  hvor /garmin videresendes (standard Garmin; testene bruker et falskt API)
//   GG_DATA_DIR    server ferdigbygde JSON-filer fra denne mappa på /data/ (statisk modus,
//                  som på GitHub Pages; brukes av testene)
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

const GARMIN = process.env.GG_GARMIN_URL ?? "https://personal.connectapi.garmin.com";

function dataDir(dir: string | undefined): Plugin {
  return {
    name: "gg-data-dir",
    configureServer(server) {
      if (!dir) return;
      server.middlewares.use("/data", (req, res, next) => {
        const file = path.join(dir, path.normalize(decodeURIComponent((req.url ?? "/").split("?")[0])).replace(/^(\.\.[/\\])+/, ""));
        if (!file.startsWith(path.resolve(dir)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        fs.createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  clearScreen: false,
  plugins: [dataDir(process.env.GG_DATA_DIR && path.resolve(process.env.GG_DATA_DIR))],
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
