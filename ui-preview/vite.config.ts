import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// A design preview of the Analyze page with shadcn/ui + Magic UI. The data comes from the real backend:
// run uvicorn on :8000, then `npm run dev` here.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8000",
      "/assets": "http://localhost:8000", // platform logos served from frontend/assets
    },
  },
})
