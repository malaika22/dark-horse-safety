"use client";

import * as React from "react";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";

/** Preview frame size in px. */
const VIEW = 224;
/** Largest side of the saved crop, so uploads stay small. */
const OUT_MAX = 512;
const MAX_ZOOM = 4;

export type CroppedPhoto = { dataUrl: string; size: number };

type Offset = { x: number; y: number };

/** Drag (or arrow keys) to position, slider to zoom; saves the area inside the circle as a square PNG. */
export function PhotoCropper({
  src,
  onCancel,
  onApply,
  onError,
}: {
  src: string;
  onCancel: () => void;
  onApply: (photo: CroppedPhoto) => void;
  onError: (message: string) => void;
}) {
  const [img, setImg] = React.useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = React.useState(1);
  const [offset, setOffset] = React.useState<Offset>({ x: 0, y: 0 });
  const drag = React.useRef<{ x: number; y: number; start: Offset } | null>(null);
  const onErrorRef = React.useRef(onError);
  React.useEffect(() => {
    onErrorRef.current = onError;
  });

  React.useEffect(() => {
    const image = new Image();
    // Saved photos come from another origin; without CORS the canvas can't be read back.
    if (!src.startsWith("data:")) image.crossOrigin = "anonymous";
    image.onload = () => setImg(image);
    image.onerror = () => onErrorRef.current("Couldn't load this photo to crop it.");
    image.src = src;
  }, [src]);

  // Pixels on screen per pixel of the source image at zoom 1: the short side fills the frame.
  const base = img ? VIEW / Math.min(img.naturalWidth, img.naturalHeight) : 1;
  const width = img ? img.naturalWidth * base * zoom : VIEW;
  const height = img ? img.naturalHeight * base * zoom : VIEW;

  function clamp(next: Offset, z = zoom): Offset {
    if (!img) return { x: 0, y: 0 };
    const maxX = (img.naturalWidth * base * z - VIEW) / 2;
    const maxY = (img.naturalHeight * base * z - VIEW) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, next.x)),
      y: Math.max(-maxY, Math.min(maxY, next.y)),
    };
  }

  function apply() {
    if (!img) return;
    const scale = base * zoom;
    const sourceSize = VIEW / scale;
    const sx = ((width - VIEW) / 2 - offset.x) / scale;
    const sy = ((height - VIEW) / 2 - offset.y) / scale;
    const size = Math.max(1, Math.min(OUT_MAX, Math.round(sourceSize)));
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return onError("Couldn't crop this photo.");
    ctx.drawImage(img, sx, sy, sourceSize, sourceSize, 0, 0, size, size);
    try {
      onApply({ dataUrl: canvas.toDataURL("image/png"), size });
    } catch {
      onError("This saved photo can't be cropped here. Upload it again to crop it.");
    }
  }

  return (
    <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-3">
      <p className="mb-3 font-sans text-[12px] uppercase text-[#71717B]">
        Drag to position · use the slider to zoom
      </p>
      <div className="mb-3 flex justify-center">
        <div
          role="group"
          tabIndex={0}
          aria-label="Crop area. Drag or use the arrow keys to move the photo."
          className="relative cursor-grab touch-none select-none overflow-hidden rounded-md bg-[#09090B] outline-none focus-visible:ring-2 focus-visible:ring-[#E4E4E7] active:cursor-grabbing"
          style={{ width: VIEW, height: VIEW }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY, start: offset };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            setOffset(clamp({ x: d.start.x + e.clientX - d.x, y: d.start.y + e.clientY - d.y }));
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 24 : 6;
            const move: Record<string, Offset> = {
              ArrowLeft: { x: -step, y: 0 },
              ArrowRight: { x: step, y: 0 },
              ArrowUp: { x: 0, y: -step },
              ArrowDown: { x: 0, y: step },
            };
            const delta = move[e.key];
            if (!delta) return;
            e.preventDefault();
            setOffset((current) => clamp({ x: current.x + delta.x, y: current.y + delta.y }));
          }}
        >
          {img ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={img.src}
              alt=""
              draggable={false}
              className="pointer-events-none absolute max-w-none"
              style={{
                width,
                height,
                left: (VIEW - width) / 2 + offset.x,
                top: (VIEW - height) / 2 + offset.y,
              }}
            />
          ) : null}
          {/* Dims everything outside the circle that becomes the avatar. */}
          <div className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_9999px_rgba(9,9,11,0.6)] ring-1 ring-white/40" />
        </div>
      </div>
      <label className="mb-3 flex items-center gap-3 font-sans text-[12px] uppercase text-[#71717B]">
        Zoom
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={zoom}
          disabled={!img}
          onChange={(e) => {
            const next = Number(e.target.value);
            setZoom(next);
            setOffset((current) => clamp(current, next));
          }}
          className="flex-1 accent-[#E4E4E7]"
        />
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <DashboardToolbarButton onClick={onCancel}>Cancel</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={!img} onClick={apply}>
          Apply Crop
        </DashboardToolbarButton>
      </div>
    </div>
  );
}
