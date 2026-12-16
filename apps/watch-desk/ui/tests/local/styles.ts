import { readFileSync } from "node:fs";

// Exercise the product rules without requiring a Tailwind build or fetching imports.
const css = readFileSync(new URL("../../src/index.css", import.meta.url), "utf8")
  .replace(/^@import.*$/gm, "")
  .replace("@theme {", ":root {");
const brand = readFileSync(new URL("../../src/brand.css", import.meta.url), "utf8").replace(
  '@plugin "daisyui/theme" {',
  ":root {",
);

export const deskStyles = brand + "\n" + css;
