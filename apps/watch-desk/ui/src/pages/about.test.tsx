import { expect, test } from "bun:test";
import { render } from "@testing-library/react";
import About from "./about";

test("the Watch Desk notice downloads unchanged under a portable filename", async () => {
  const view = render(<About />);
  const link = view.getByRole("link", { name: "Watch Desk license" });
  expect(link.getAttribute("download")).toBe("watch-desk-license.txt");
  const source = await Bun.file(new URL("../../../LICENSE", import.meta.url)).text();
  expect(link.getAttribute("href")).toBe(
    `data:text/plain;charset=utf-8,${encodeURIComponent(source)}`
  );
});
