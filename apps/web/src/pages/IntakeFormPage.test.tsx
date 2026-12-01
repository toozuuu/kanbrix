import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntakeFormPage } from "./IntakeFormPage";
import { api } from "../lib/api";

describe("IntakeFormPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("loads a public intake form and submits a ticket", async () => {
    vi.spyOn(api.forms, "getPublic").mockResolvedValue({
      slug: "support-intake",
      title: "Customer Bug Report",
      description: "Report issues directly to engineering.",
      project_name: "Core Platform",
      project_key: "CORE",
      default_type: "Bug",
      default_priority: "High",
    });
    const submitSpy = vi.spyOn(api.forms, "submitPublic").mockResolvedValue({
      identifier: "CORE-104",
      issue_id: "iss-104",
    });

    render(
      <MemoryRouter initialEntries={["/forms/support-intake"]}>
        <Routes>
          <Route path="/forms/:slug" element={<IntakeFormPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "Customer Bug Report" })).toBeInTheDocument();
    expect(screen.getByLabelText("Issue type")).toHaveValue("Bug");
    expect(screen.getByLabelText("Priority")).toHaveValue("High");

    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "Login button unresponsive" } });
    fireEvent.change(screen.getByLabelText("Your name (optional)"), { target: { value: "Grace Hopper" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));

    await waitFor(() =>
      expect(submitSpy).toHaveBeenCalledWith("support-intake", {
        title: "Login button unresponsive",
        description: undefined,
        type: "Bug",
        priority: "High",
        reporter_name: "Grace Hopper",
        reporter_email: undefined,
      }),
    );

    expect(await screen.findByText("CORE-104")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Request submitted" })).toBeInTheDocument();
  });
});
