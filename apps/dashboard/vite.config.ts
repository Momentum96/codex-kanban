import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiTarget = process.env.CK_DASHBOARD_API_TARGET ?? "http://127.0.0.1:0";

export default defineConfig({
  build: {
    outDir: "dist/client"
  },
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": apiTarget
    }
  }
});
