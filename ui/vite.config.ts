import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Built into ui/dist and served by the bot's local server
// (http://127.0.0.1:4317). In dev mode, API calls go to that server.
// `npm run build:demo` builds the demo website into ui/dist-demo: the
// same screens with sample data (src/demo/), for any web host.
export default defineConfig(({ mode }) => mode === "demo"
  ? {
      plugins: [react()],
      base: "./",
      define: { "import.meta.env.VITE_DEMO": JSON.stringify("1") },
      build: { outDir: "dist-demo" }
    }
  : {
      plugins: [react()],
      // Folds the demo branches away, so the demo files are not in this build
      define: { "import.meta.env.VITE_DEMO": JSON.stringify("0") },
      server: { proxy: { "/api": "http://127.0.0.1:4317" } }
    });
