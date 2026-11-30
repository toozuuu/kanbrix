import { useEffect, useRef, useState } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { Modal } from "./Modal";
import { Button } from "./Button";

interface AvatarCropModalProps {
  file: File | null;
  shape?: "circle" | "rounded";
  title?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (croppedFile: File) => Promise<void> | void;
}

const VIEWPORT_SIZE = 240;
const OUTPUT_SIZE = 512;

export function AvatarCropModal({
  file,
  shape = "circle",
  title = "Crop photo",
  busy = false,
  onClose,
  onConfirm,
}: AvatarCropModalProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!file) {
      setImageUrl(null);
      setNaturalSize(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const baseScale = naturalSize
    ? Math.max(VIEWPORT_SIZE / naturalSize.width, VIEWPORT_SIZE / naturalSize.height)
    : 1;
  const effectiveScale = baseScale * zoom;

  const clampOffset = (x: number, y: number, scale: number) => {
    if (!naturalSize) return { x: 0, y: 0 };
    const maxX = Math.max(0, (naturalSize.width * scale - VIEWPORT_SIZE) / 2);
    const maxY = Math.max(0, (naturalSize.height * scale - VIEWPORT_SIZE) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, x)),
      y: Math.min(maxY, Math.max(-maxY, y)),
    };
  };

  const handleZoomChange = (nextZoom: number) => {
    setZoom(nextZoom);
    setOffset((prev) => clampOffset(prev.x, prev.y, baseScale * nextZoom));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (busy) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      startX: offset.x,
      startY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setOffset(
      clampOffset(dragStartRef.current.startX + dx, dragStartRef.current.startY + dy, effectiveScale),
    );
  };

  const handlePointerUp = () => {
    setDragging(false);
    dragStartRef.current = null;
  };

  const handleSave = async () => {
    const img = imgRef.current;
    if (!file || !img || !naturalSize) return;

    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      await onConfirm(file);
      return;
    }

    const ratio = OUTPUT_SIZE / VIEWPORT_SIZE;
    const drawW = naturalSize.width * effectiveScale * ratio;
    const drawH = naturalSize.height * effectiveScale * ratio;
    const drawX = (OUTPUT_SIZE - drawW) / 2 + offset.x * ratio;
    const drawY = (OUTPUT_SIZE - drawH) / 2 + offset.y * ratio;

    ctx.drawImage(img, drawX, drawY, drawW, drawH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) {
      await onConfirm(file);
      return;
    }

    const baseName = file.name.replace(/\.[^.]+$/, "") || "avatar";
    const croppedFile = new File([blob], `${baseName}.png`, { type: "image/png" });
    await onConfirm(croppedFile);
  };

  return (
    <Modal
      isOpen={!!file}
      onClose={busy ? () => {} : onClose}
      title={title}
      description="Drag to reposition and adjust zoom before uploading."
      maxWidth="sm"
    >
      <div className="space-y-4">
        <div className="flex justify-center">
          <div
            role="application"
            aria-label="Image crop area"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{ width: VIEWPORT_SIZE, height: VIEWPORT_SIZE }}
            className="relative touch-none select-none overflow-hidden rounded-xl border border-border bg-secondary/40 cursor-grab active:cursor-grabbing"
          >
            {imageUrl && (
              <img
                ref={imgRef}
                src={imageUrl}
                alt="Crop preview"
                draggable={false}
                onLoad={(e) => {
                  const target = e.currentTarget;
                  setNaturalSize({
                    width: target.naturalWidth || VIEWPORT_SIZE,
                    height: target.naturalHeight || VIEWPORT_SIZE,
                  });
                }}
                style={
                  naturalSize
                    ? {
                        width: naturalSize.width * effectiveScale,
                        height: naturalSize.height * effectiveScale,
                        transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
                      }
                    : undefined
                }
                className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
              />
            )}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-2 border-2 border-white/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] ${
                shape === "circle" ? "rounded-full" : "rounded-xl"
              }`}
            />
          </div>
        </div>

        <label className="flex items-center gap-3 text-xs text-muted-foreground">
          <ZoomOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          <input
            type="range"
            aria-label="Zoom"
            min={1}
            max={3}
            step={0.05}
            value={zoom}
            disabled={busy}
            onChange={(e) => handleZoomChange(Number(e.target.value))}
            className="w-full accent-primary"
          />
          <ZoomIn className="h-4 w-4 shrink-0" aria-hidden="true" />
        </label>

        <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            isLoading={busy}
            disabled={!naturalSize}
            onClick={() => void handleSave()}
          >
            Crop & Upload
          </Button>
        </div>
      </div>
    </Modal>
  );
}
