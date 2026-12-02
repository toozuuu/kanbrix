import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ResetPasswordPage } from "./ResetPasswordPage";
import { ToastProvider } from "../components/ui/Toast";
import { api } from "../lib/api";

describe("ResetPasswordPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("disables submit when token is missing", () => {
    render(
      <MemoryRouter initialEntries={["/reset-password"]}>
        <ToastProvider>
          <ResetPasswordPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: "Update password" })).toBeDisabled();
  });

  it("validates matching passwords and submits password reset", async () => {
    const spy = vi.spyOn(api.auth, "confirmPasswordReset").mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter initialEntries={["/reset-password?token=reset-tok-123"]}>
        <ToastProvider>
          <Routes>
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/login" element={<div>Login screen</div>} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "SuperSecret123" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "Mismatch123" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(spy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "SuperSecret123" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith({ token: "reset-tok-123", password: "SuperSecret123" });
    });
    expect(await screen.findByText("Login screen")).toBeInTheDocument();
  });
});
