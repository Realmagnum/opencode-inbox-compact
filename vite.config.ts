import { defineConfig } from "vite"
import { gui } from "@opencode/plugin/gui/vite"

export default defineConfig({
  plugins: [gui()],
  build: {
    lib: {
      entry: "src/plugin.ts",
      name: "opencode-inbox-compact",
      formats: ["cjs"],
      fileName: () => "gui-experimental.cjs",
    },
  },
})