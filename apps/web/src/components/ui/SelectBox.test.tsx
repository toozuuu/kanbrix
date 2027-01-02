import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { SelectBox } from "./SelectBox";

afterEach(cleanup);

it("keeps a saved choice selected until its options load", () => {
  const { rerender } = render(
    <SelectBox aria-label="Priority" value="urgent" unavailableLabel="Saved priority" onChange={() => {}}>
      <option value="normal">Normal</option>
    </SelectBox>,
  );

  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("urgent");
  expect((screen.getByRole("option", { name: "Saved priority" }) as HTMLOptionElement).disabled).toBe(true);

  rerender(
    <SelectBox aria-label="Priority" value="urgent" onChange={() => {}}>
      <option value="normal">Normal</option>
      <option value="urgent">Urgent</option>
    </SelectBox>,
  );

  expect((screen.getByRole("option", { name: "Urgent" }) as HTMLOptionElement).selected).toBe(true);
  expect(screen.queryByText("Saved priority")).toBeNull();
});

it("renders a truncated overlay label for the selected option", () => {
  const { container } = render(
    <SelectBox aria-label="Parent page" fullWidth value="doc-1" onChange={() => {}}>
      <option value="doc-1">Property Management Data Service: Secret Key Flow for Developers</option>
    </SelectBox>,
  );

  const overlay = container.querySelector(".select-box-value");
  expect(overlay).toHaveTextContent("Property Management Data Service: Secret Key Flow for Developers");
  expect(screen.getByRole("combobox")).toHaveClass("select-box-has-overlay");
});

it("applies compact sizing and custom overlay label classes", () => {
  const { container } = render(
    <SelectBox aria-label="Priority" size="sm" labelClassName="text-red-700" value="Urgent" onChange={() => {}}>
      <option value="Urgent">Urgent</option>
    </SelectBox>,
  );

  expect(container.querySelector(".select-box")).toHaveClass("select-box-sm");
  expect(container.querySelector(".select-box-value")).toHaveClass("text-red-700");
});
