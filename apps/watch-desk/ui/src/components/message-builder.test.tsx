import { expect, spyOn, test } from "bun:test";
import { fireEvent, waitFor } from "@testing-library/react";
import type { BuilderDraft, BuilderFields, BuilderSave } from "../gen/contracts";
import { renderWithProviders } from "../test-utils/render";
import { MessageBuilder } from "./message-builder";
import { genadmin } from "./builder-format";

const sample = Object.fromEntries(
  Object.entries(genadmin.fields).map(([key, field]) => [key, field.example])
) as BuilderFields;

test("the complete schema example matches the Rust scanner fixture", async () => {
  const file = new URL(
    "../../../../../backend/crates/parse-command-parser-api/tests/fixtures/genadmin.txt",
    import.meta.url
  );
  expect(genadmin.validate(sample)).toEqual({});
  const expected = `MSGID/GENADMIN/LIBRARY/001//
SUBJ/Reading room hours//
REF/A/GENADMIN/LIBRARY/151400ZDEC2026/001//
POC/Front desk//
AKNLDG/YES/INST:Reply to the front desk//
RMKS/The library opens at 0900.//
`;
  expect(genadmin.preview(sample)).toBe(expected);
  // The standalone watch-desk image only copies the UI build context.
  if (await Bun.file(file).exists()) expect(await Bun.file(file).text()).toBe(expected);
});

test("references, acknowledgements, blank content and separators are checked before export", () => {
  const check = (fields: Partial<BuilderFields>) => genadmin.validate({ ...sample, ...fields });
  expect(check({ referenceDtg: "291400ZFEB2024" })).toEqual({});
  for (const referenceDtg of ["291400ZFEB2026", "312400ZJAN2026", "012360ZJAN2024", ""]) {
    expect(check({ referenceDtg }).referenceDtg).toBeTruthy();
  }
  expect(check({ instructions: "" }).instructions).toBeTruthy();
  expect(check({ acknowledgement: "NO" }).instructions).toBeTruthy();
  expect(check({ acknowledgement: "NO", instructions: "" })).toEqual({});
  expect(check({ subject: " " }).subject).toBeTruthy();
  expect(check({ serial: "1234567890123" }).serial).toBeTruthy();
  expect(check({ contact: "Front/desk" }).contact).toBeTruthy();
  expect(check({ remarks: "Text\nRMKS/another set//" }).remarks).toBeTruthy();
});

test("save and reopen an incomplete draft, complete it and review the export", async () => {
  let items: BuilderDraft[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
    expect(String(path)).toBe("/api/v1/message-drafts");
    if (init?.body) {
      const input: BuilderSave = JSON.parse(String(init.body));
      items = input.remove ? [] : [{ ...input.draft, id: "draft-1", revision: 1 }];
    }
    return Response.json({ items });
  });
  try {
    const view = renderWithProviders(<MessageBuilder />);
    const click = (name: string) => fireEvent.click(view.getByRole("button", { name }));
    const change = (label: string, value: string) =>
      fireEvent.change(view.getByLabelText(label), { target: { value } });
    click("New message");
    await waitFor(() =>
      expect(view.getByLabelText("Private drafts").hasAttribute("disabled")).toBe(false)
    );
    expect(view.getByRole("heading", { name: "Live preview" })).toBeTruthy();
    expect(view.getByText("Resolve the marked fields before final review.")).toBeTruthy();
    expect(view.getByLabelText(genadmin.fields.remarks.label).tagName).toBe("TEXTAREA");
    fireEvent.click(view.getByRole("button", { name: /Go to first error/ }));
    expect(document.activeElement).toBe(document.querySelector('dialog [aria-invalid="true"]'));
    const subject = view.getByLabelText("Subject");
    expect(document.getElementById(subject.id + "-help")).toHaveClass("text-error");
    expect(subject.closest(".builder-columns")).toBeTruthy();
    expect(subject.parentElement?.querySelector("span")?.textContent).toBe("Required");
    change("Subject", sample.subject);
    expect(subject.parentElement?.querySelector("span")?.textContent).toBe("Required");
    expect(view.getByRole("button", { name: "Final review" }).hasAttribute("disabled")).toBe(true);
    click("Save private draft");
    await view.findByText("Private draft saved.");
    expect(view.getByRole("button", { name: "Delete draft" })).toBeTruthy();
    click("Close message builder");
    expect(view.queryByLabelText("Private drafts")).toBeNull();
    click("New message");
    await view.findByRole("option", { name: /Reading room hours/ });
    change("Private drafts", "draft-1");
    expect((view.getByLabelText("Subject") as HTMLInputElement).value).toBe(sample.subject);
    for (const field of Object.values(genadmin.fields)) change(field.label, field.example);
    expect(view.getByText("Ready for final review.")).toBeTruthy();
    click("Final review");
    expect(view.getByRole("button", { name: "Download text" })).toBeTruthy();
    expect(document.querySelector("dialog pre")?.textContent).toBe(genadmin.preview(sample));
    click("Edit");
    const confirm = spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      const requests = fetch.mock.calls.length;
      click("Delete draft");
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fetch.mock.calls.length).toBe(requests);
      expect(items).toHaveLength(1);
      click("Delete draft");
      await view.findByText("Draft deleted.");
      expect(items).toHaveLength(0);
      expect(view.queryByRole("button", { name: "Delete draft" })).toBeNull();
    } finally {
      confirm.mockRestore();
    }
  } finally {
    fetch.mockRestore();
  }
});
