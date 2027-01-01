import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DateField } from "./DateField";

vi.mock("../../context/useConfiguration", () => ({
  useConfiguration: () => ({ data: undefined }),
}));

afterEach(cleanup);

describe("DateField", () => {
  it("opens calendar dialog and selects an ISO date", () => {
    const onChange = vi.fn();
    render(<DateField label="Due date" value="2027-01-10" onChange={onChange} />);

    const input = screen.getByLabelText("Due date") as HTMLInputElement;
    expect(input.value).toBe("2027-01-10");

    fireEvent.click(input);
    fireEvent.click(screen.getByRole("button", { name: "January 15, 2027" }));
    expect(onChange).toHaveBeenCalledWith("2027-01-15");
  });

  it("supports includeTime mode with hour and minute dropdowns", () => {
    const onChange = vi.fn();
    render(
      <DateField
        label="Window start"
        includeTime
        size="sm"
        value="2027-01-10T09:30"
        onChange={onChange}
      />,
    );

    const input = screen.getByLabelText("Window start") as HTMLInputElement;
    expect(input.value).toBe("2027-01-10 09:30");

    fireEvent.click(input);
    fireEvent.change(screen.getByRole("combobox", { name: "Window start hour" }), {
      target: { value: "14" },
    });
    expect(onChange).toHaveBeenCalledWith("2027-01-10T14:30");

    fireEvent.change(screen.getByRole("combobox", { name: "Window start minute" }), {
      target: { value: "45" },
    });
    expect(onChange).toHaveBeenCalledWith("2027-01-10T09:45");
  });

  it("respects disabled state and hides clear button", () => {
    const onChange = vi.fn();
    render(<DateField label="Start date" disabled value="2027-01-10" onChange={onChange} />);

    const input = screen.getByLabelText("Start date") as HTMLInputElement;
    expect(input).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Clear Start date" })).toBeNull();
  });
});
