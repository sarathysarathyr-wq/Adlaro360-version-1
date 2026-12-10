import { useCallback, useEffect, useRef, useState, type MouseEvent, type TouchEvent, type WheelEvent } from "react";
import { Maximize2, Minimize2, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { clampScreenshotZoom } from "@/lib/query-features-rules";

const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;
const CLICK_ZOOM_STEP = 1;
const DRAG_THRESHOLD_PX = 5;

export default function ScreenshotPreview({
  url,
  name,
  onClose,
}: {
  url: string;
  name: string;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [browserFull, setBrowserFull] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [area, setArea] = useState<{ width: number; height: number } | null>(null);

  const container = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const lastAutoMouseRef = useRef<{ x: number; y: number } | null>(null);
  const lastClickTimeRef = useRef<number>(0);
  const dblClickStartZoomRef = useRef<number>(1);
  const dragMovedAtRef = useRef<number>(0);
  const touchMovedAtRef = useRef<number>(0);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, startPanX: 0, startPanY: 0, moved: false });
  const touchRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, startPanX: 0, startPanY: 0, moved: false });

  const handleClose = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    setBrowserFull(false);
    onClose();
  }, [onClose]);

  useEffect(() => {
    const onFsChange = () => setBrowserFull(!!document.fullscreenElement);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };
    const onWindowMouseUp = () => {
      if (dragRef.current.active) {
        dragRef.current.active = false;
        setDragging(false);
      }
    };

    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mouseup", onWindowMouseUp);

    const el = stage.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setArea({ width: rect.width, height: rect.height });
      }
    }
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setArea({ width: rect.width, height: rect.height });
      }
    });
    if (el) observer.observe(el);

    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mouseup", onWindowMouseUp);
      observer.disconnect();
    };
  }, [handleClose]);

  const toggleFullscreen = async () => {
    setError("");
    if (browserFull && !document.fullscreenElement) {
      setBrowserFull(false);
      return;
    }
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (container.current?.requestFullscreen) {
        await container.current.requestFullscreen();
      } else {
        setBrowserFull((value) => !value);
      }
    } catch {
      setBrowserFull((value) => !value);
    }
  };

  const fallbackW = typeof window !== "undefined" ? Math.max(320, window.innerWidth) : 1024;
  const fallbackH = typeof window !== "undefined" ? Math.max(240, window.innerHeight - 56) : 700;
  const stageW = area?.width ?? fallbackW;
  const stageH = area?.height ?? fallbackH;

  const fit = natural
    ? Math.min(
        Math.max(stageW - 32, 100) / Math.max(natural.width, 1),
        Math.max(stageH - 32, 100) / Math.max(natural.height, 1),
        1,
      )
    : 1;
  const baseW = natural ? natural.width * fit : Math.min(stageW * 0.85, 720);
  const baseH = natural ? natural.height * fit : Math.min(stageH * 0.85, 540);

  const clampPan = useCallback(
    (x: number, y: number, targetZoom: number) => {
      if (targetZoom <= 1) return { x: 0, y: 0 };
      const scaledW = baseW * targetZoom;
      const scaledH = baseH * targetZoom;
      const maxX = Math.max(0, Math.max((scaledW - stageW) / 2, (baseW * (targetZoom - 1)) / 2));
      const maxY = Math.max(0, Math.max((scaledH - stageH) / 2, (baseH * (targetZoom - 1)) / 2));
      return {
        x: Math.min(maxX, Math.max(-maxX, x)),
        y: Math.min(maxY, Math.max(-maxY, y)),
      };
    },
    [baseW, baseH, stageW, stageH],
  );

  const applyZoom = useCallback(
    (
      rawZoom: number,
      clientX?: number,
      clientY?: number,
      overrideFrom?: { zoom: number; pan: { x: number; y: number } },
    ) => {
      const baseZoom = overrideFrom?.zoom ?? zoom;
      const basePan = overrideFrom?.pan ?? pan;
      const nextZoom = clampScreenshotZoom(Number(rawZoom.toFixed(2)));
      if (nextZoom <= 1) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      const el = stage.current;
      const ratio = nextZoom / baseZoom;
      if (el && typeof clientX === "number" && typeof clientY === "number") {
        const rect = el.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const dx = clientX - centerX;
        const dy = clientY - centerY;
        const rawX = dx - (dx - basePan.x) * ratio;
        const rawY = dy - (dy - basePan.y) * ratio;
        setZoom(nextZoom);
        setPan(clampPan(rawX, rawY, nextZoom));
        lastAutoMouseRef.current = { x: clientX, y: clientY };
      } else {
        setZoom(nextZoom);
        setPan(clampPan(basePan.x * ratio, basePan.y * ratio, nextZoom));
      }
    },
    [clampPan, pan, zoom],
  );

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    lastAutoMouseRef.current = null;
  }, []);

  const handleStageMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    if (zoom > 1) {
      e.preventDefault();
    }
    dragMovedAtRef.current = 0;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
      moved: false,
    };
    setDragging(true);
    lastAutoMouseRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleStageMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        dragRef.current.moved = true;
        dragMovedAtRef.current = Date.now();
      }
      if (zoom > 1) {
        setPan(clampPan(dragRef.current.startPanX + dx, dragRef.current.startPanY + dy, zoom));
      }
      lastAutoMouseRef.current = { x: e.clientX, y: e.clientY };
      return;
    }

    if (zoom <= 1) {
      lastAutoMouseRef.current = { x: e.clientX, y: e.clientY };
      return;
    }

    const prev = lastAutoMouseRef.current;
    lastAutoMouseRef.current = { x: e.clientX, y: e.clientY };
    if (!prev) return;
    const moveX = e.clientX - prev.x;
    const moveY = e.clientY - prev.y;
    if (moveX === 0 && moveY === 0) return;
    setPan((curr) => clampPan(curr.x + moveX, curr.y + moveY, zoom));
  };

  const handleStageMouseUp = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    dragRef.current.active = false;
    setDragging(false);
  };

  const handleStageMouseLeave = () => {
    lastAutoMouseRef.current = null;
  };

  const handleImageClick = (e: MouseEvent<HTMLImageElement>) => {
    e.stopPropagation();
    if (dragRef.current.moved) {
      dragRef.current.moved = false;
      return;
    }
    const now = Date.now();
    if (e.detail <= 1 && now - lastClickTimeRef.current > 350) {
      dblClickStartZoomRef.current = zoom;
    } else if (e.detail === 1) {
      dblClickStartZoomRef.current = zoom;
    }
    lastClickTimeRef.current = now;
    const nextZoom = zoom >= MAX_ZOOM ? 1 : Math.min(MAX_ZOOM, zoom + CLICK_ZOOM_STEP);
    applyZoom(nextZoom, e.clientX, e.clientY);
  };

  const handleImageDoubleClick = (e: MouseEvent<HTMLImageElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (dragRef.current.moved) {
      dragRef.current.moved = false;
      return;
    }
    const now = Date.now();
    const startZoom =
      lastClickTimeRef.current > 0 && now - lastClickTimeRef.current <= 500
        ? dblClickStartZoomRef.current
        : zoom;
    lastClickTimeRef.current = 0;
    if (startZoom > 1) {
      resetZoom();
    } else {
      applyZoom(1 + CLICK_ZOOM_STEP, e.clientX, e.clientY, { zoom: 1, pan: { x: 0, y: 0 } });
    }
  };

  const handleStageClick = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (imageRef.current && (e.target === imageRef.current || imageRef.current.contains(e.target as Node))) {
      return;
    }
    const recentDrag =
      dragRef.current.moved && (dragMovedAtRef.current === 0 || Date.now() - dragMovedAtRef.current < 250);
    const recentTouchDrag =
      touchRef.current.moved && Date.now() - touchMovedAtRef.current < 250;
    dragRef.current.moved = false;
    touchRef.current.moved = false;
    if (recentDrag || recentTouchDrag) {
      return;
    }
    handleClose();
  };

  const handleStageDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (zoom > 1) {
      resetZoom();
    }
  };

  const handleStageWheel = (e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
    applyZoom(zoom + delta, e.clientX, e.clientY);
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.touches.length !== 1) return;
    const touch = e.touches[0]!;
    touchMovedAtRef.current = 0;
    touchRef.current = {
      active: true,
      startX: touch.clientX,
      startY: touch.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
      moved: false,
    };
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!touchRef.current.active || e.touches.length !== 1) return;
    const touch = e.touches[0]!;
    const dx = touch.clientX - touchRef.current.startX;
    const dy = touch.clientY - touchRef.current.startY;
    if (Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      touchRef.current.moved = true;
      touchMovedAtRef.current = Date.now();
    }
    if (zoom > 1) {
      setPan(clampPan(touchRef.current.startPanX + dx, touchRef.current.startPanY + dy, zoom));
    }
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    touchRef.current.active = false;
  };

  const displayWidth = natural ? Math.round(natural.width * fit) : undefined;
  const displayHeight = natural ? Math.round(natural.height * fit) : undefined;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) handleClose(); }}>
      <DialogContent
        ref={container}
        aria-describedby={undefined}
        className={`qd-preview-dialog qd-preview-full left-0 top-0 translate-x-0 translate-y-0 ${browserFull ? "qd-preview-native-full" : ""}`}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="qd-preview-head">
          <DialogTitle className="qd-preview-name">{name}</DialogTitle>
          <div className="qd-preview-tools">
            <Button
              variant="ghost"
              size="icon"
              title="Zoom out"
              aria-label="Zoom out"
              disabled={zoom <= 1}
              onClick={() => applyZoom(zoom - ZOOM_STEP)}
            >
              <ZoomOut />
            </Button>
            <button
              type="button"
              className="qd-zoom-value"
              onClick={resetZoom}
              title="Reset zoom (100%)"
              aria-label={`Zoom ${Math.round(zoom * 100)}%, click to reset`}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>Reset ({Math.round(zoom * 100)}%)</span>
            </button>
            <Button
              variant="ghost"
              size="icon"
              title="Zoom in"
              aria-label="Zoom in"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => applyZoom(zoom + ZOOM_STEP)}
            >
              <ZoomIn />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title={browserFull ? "Exit full screen" : "Full screen"}
              aria-label={browserFull ? "Exit image full screen" : "Image full screen"}
              onClick={() => void toggleFullscreen()}
            >
              {browserFull ? <Minimize2 /> : <Maximize2 />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="qd-preview-close-btn"
              title="Close (ESC)"
              aria-label="Close preview"
              onClick={handleClose}
            >
              <X />
            </Button>
          </div>
        </div>
        <div
          className={`qd-preview-stage ${zoom > 1 ? (dragging ? "is-dragging" : "is-zoomed") : ""}`}
          ref={stage}
          onClick={handleStageClick}
          onMouseDown={handleStageMouseDown}
          onMouseMove={handleStageMouseMove}
          onMouseUp={handleStageMouseUp}
          onMouseLeave={handleStageMouseLeave}
          onDoubleClick={handleStageDoubleClick}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onWheel={handleStageWheel}
        >
          <div
            className="qd-preview-canvas"
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            }}
          >
            <img
              ref={imageRef}
              src={url}
              alt={name}
              draggable={false}
              onClick={handleImageClick}
              onDoubleClick={handleImageDoubleClick}
              onLoad={(e) => {
                if (e.currentTarget.naturalWidth > 0 && e.currentTarget.naturalHeight > 0) {
                  setNatural({
                    width: e.currentTarget.naturalWidth,
                    height: e.currentTarget.naturalHeight,
                  });
                }
              }}
              onError={() => setError("Image could not be loaded. Close and reopen the preview.")}
              style={
                displayWidth && displayHeight
                  ? { width: displayWidth, height: displayHeight }
                  : { maxWidth: "calc(100vw - 32px)", maxHeight: "calc(100vh - 96px)" }
              }
            />
          </div>
        </div>
        {error && <div role="alert" className="qd-inline-error">{error}</div>}
      </DialogContent>
    </Dialog>
  );
}