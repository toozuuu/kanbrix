import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { CustomerPortalPage } from "./CustomerPortalPage";

const portal = vi.hoisted(() => ({
  get: vi.fn().mockResolvedValue({ title: "Support", slug: "help", request_types: [] }),
  createRequest: vi.fn().mockResolvedValue({ id: "ticket", identifier: "T-1", status_name: "Open", upload_token: "upload" }),
  uploadAttachment: vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("Offline")).mockResolvedValue({}),
}));
vi.mock("../lib/serviceDeskApi", () => ({ serviceDeskApi: { publicPortal: portal } }));
vi.mock("../components/ui/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

it("retries only failed uploads on the original portal request", async () => {
  render(
    <MemoryRouter initialEntries={["/portal/help"]}>
      <Routes>
        <Route path="/portal/:slug" element={<CustomerPortalPage />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByLabelText(/Summary/), { target: { value: "Printer error" } });
  const files = [new File(["1"], "one.txt"), new File(["2"], "two.txt")];
  fireEvent.change(screen.getByLabelText(/Attachments \(PDF/), { target: { files } });
  fireEvent.click(screen.getByRole("button", { name: /Submit Request/ }));
  expect(await screen.findByText("Offline")).toBeInTheDocument();
  expect(screen.getByText(/Request T-1 created/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry attachments" }));
  await screen.findByRole("button", { name: /Submit Request/ });
  expect(portal.createRequest).toHaveBeenCalledTimes(1);
  expect(portal.uploadAttachment).toHaveBeenCalledTimes(3);
  expect(portal.uploadAttachment).toHaveBeenLastCalledWith("help", "ticket", files[1], expect.objectContaining({ uploadToken: "upload" }));
});
