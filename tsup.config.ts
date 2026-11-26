import { defineConfig } from "tsup";

// ESM + CJS builds with bundled type declarations
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  target: "es2022",
});
