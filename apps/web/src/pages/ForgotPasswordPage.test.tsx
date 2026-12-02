import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ForgotPasswordPage } from "./ForgotPasswordPage";
import { ToastProvider } from "../components/ui/Toast";
import { api } from "../lib/api";

describe("ForgotPasswordPage", () => {
  it("submits email and shows confirmation message", async () => {
    const spy = vi.spyOn(api.auth, "requestPasswordReset").mockResolvedValueOnce({ ok: true });

    render(
      <MemoryRouter>
        <ToastProvider>
          <ForgotPasswordPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith("ada@example.com");
    });
    expect(await screen.findByText(/Check your inbox for a reset link/i)).toBeInTheDocument();
  });
});
