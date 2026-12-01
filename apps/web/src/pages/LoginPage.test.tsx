import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { LoginPage } from "./LoginPage";
import { ApiError } from "../lib/api";

const loginMock = vi.fn();
const toastMock = vi.fn();

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ login: loginMock }),
}));

vi.mock("../components/ui/Toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      auth: {
        ...actual.api.auth,
        oidcConfig: vi.fn().mockResolvedValue({ enabled: false }),
      },
    },
  };
});

describe("LoginPage MFA challenge", () => {
  it("reveals TOTP input on MFA_REQUIRED and resubmits with totp_code", async () => {
    loginMock
      .mockRejectedValueOnce(new ApiError(401, "MFA_REQUIRED", "MFA_REQUIRED"))
      .mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret123" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    const totpInput = await screen.findByLabelText("Authenticator or recovery code");
    expect(totpInput).toBeInTheDocument();

    fireEvent.change(totpInput, { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenLastCalledWith("ada@example.com", "secret123", undefined, "654321");
    });
  });
});
