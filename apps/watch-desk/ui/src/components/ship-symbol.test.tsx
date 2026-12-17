import { expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { ShipSymbol } from "./ship-symbol";

test("ship symbols keep affiliation colors and domain-specific frames", () => {
  const cases = [
    ["surface", "unknown", "26.75 26.75 146.5 146.5", "M63,63", "#ffff80"],
    ["surface", "friend", "36 36 128 128", null, "#80e0ff"],
    ["subsurface", "unknown", "21 46 158 138", "m 65,50", "#ffff80"],
    ["subsurface", "friend", "41 46 118 128", "m 45,50", "#80e0ff"],
  ] as const;
  for (const [domain, affiliation, box, pathStart, fill] of cases) {
    const view = render(<ShipSymbol domain={domain} affiliation={affiliation} />);
    try {
      const symbol = view.getByRole("img");
      expect(symbol.getAttribute("viewBox")).toBe(box);
      const frame = symbol.querySelector(pathStart === null ? "circle" : "path");
      expect(frame?.getAttribute("fill")).toBe(fill);
      if (pathStart !== null) expect(frame?.getAttribute("d")?.startsWith(pathStart)).toBe(true);
    } finally {
      view.unmount();
    }
  }
});
