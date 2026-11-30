import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AvatarCropModal } from "./AvatarCropModal";

describe("AvatarCropModal", () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:avatar-preview"),
      revokeObjectURL: vi.fn(),
    });
  });

  it("crops the image via canvas and calls onConfirm with a PNG File", async () => {
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
      cb(new Blob(["png-bytes"], { type: "image/png" })),
    );

    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const file = new File(["img"], "photo.jpg", { type: "image/jpeg" });

    render(
      <AvatarCropModal
        file={file}
        title="Crop profile photo"
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const img = screen.getByAltText("Crop preview") as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { configurable: true, value: 800 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: 600 });
    fireEvent.load(img);

    const zoomSlider = screen.getByRole("slider", { name: "Zoom" });
    fireEvent.change(zoomSlider, { target: { value: "1.5" } });

    fireEvent.click(screen.getByRole("button", { name: "Crop & Upload" }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
    const uploaded = onConfirm.mock.calls[0][0] as File;
    expect(uploaded).toBeInstanceOf(File);
    expect(uploaded.name).toBe("photo.png");
    expect(uploaded.type).toBe("image/png");
    expect(drawImage).toHaveBeenCalledOnce();
  });
});
