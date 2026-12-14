import { defineConfig } from "vite";

export default defineConfig({
  // The page runs in the Android WebView of the DJI remote controller, which
  // may lag well behind current Chrome.
  build: { target: "chrome80", cssTarget: "chrome80" },
  server: {
    port: 5174,
    proxy: { "/api": { target: "http://localhost:3000", rewrite: (p) => p.replace(/^\/api/, "") } },
  },
});
