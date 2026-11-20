/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiTarget = env.VITE_DEV_API || "http://localhost:8000";
  // The browser always calls /api on the same site; in development Vite forwards it to the Python API.
  const proxy = { "/api": { target: apiTarget, changeOrigin: true } };
  return {
    plugins: [react()],
    server: { port: 5173, strictPort: true, proxy },
    preview: { port: 4173, strictPort: true, proxy },
    build: {
      target: "es2022",
      sourcemap: true,
      chunkSizeWarningLimit: 800,
      rollupOptions: {
        output: {
          // Libraries change less often than Boost's own screens, so browsers can keep them longer.
          manualChunks(id: string) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("firebase")) return "firebase";
            if (/node_modules\/(react|react-dom|react-router|scheduler|@tanstack)\//.test(id)) return "react";
            return "libs";
          },
        },
      },
    },
    test: { environment: "node" },
  };
});
