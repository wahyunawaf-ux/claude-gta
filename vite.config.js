import { defineConfig } from "vite";

export default defineConfig({
  // Relative asset paths so the production build works on GitHub Pages subpaths.
  base: "./",
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 4000,
  },
  server: { host: "127.0.0.1", port: 5174 },
  preview: { host: "127.0.0.1", port: 5173 },
});
