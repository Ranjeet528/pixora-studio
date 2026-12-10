"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Brush,
  CheckCircle2,
  Download,
  Eraser,
  Hand,
  Layers,
  LoaderCircle,
  Maximize2,
  RotateCcw,
  ScanEye,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";

const ZOOM_LEVELS = [1, 1.5, 2, 3, 4];
const BRUSH_PRESETS = [10, 30, 60, 120];

const TOOLS = [
  {
    id: "remove",
    label: "Remove",
    key: "E",
    icon: Eraser,
    active: "border-red-500/60 bg-red-500/10 text-red-200",
    ring: "border-red-400 bg-red-400/10",
    hint: "Paint over leftover background",
  },
  {
    id: "restore",
    label: "Restore",
    key: "B",
    icon: Brush,
    active: "border-green-500/60 bg-green-500/10 text-green-200",
    ring: "border-green-400 bg-green-400/10",
    hint: "Paint over parts of the product that were cut",
  },
  {
    id: "pan",
    label: "Move",
    key: "H",
    icon: Hand,
    active: "border-purple-500/60 bg-purple-500/10 text-purple-200",
    ring: "border-purple-400",
    hint: "Drag to move around when zoomed in",
  },
];

function EditorContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const imageId = searchParams.get("imageId");
  const maskId = searchParams.get("maskId");
  const width = Number(searchParams.get("width"));
  const height = Number(searchParams.get("height"));

  const exportWidth = Number(searchParams.get("exportWidth")) || 1254;
  const exportHeight = Number(searchParams.get("exportHeight")) || 1254;
  const exportFormat = searchParams.get("format") || "JPG";
  const exportQuality = Number(searchParams.get("quality")) || 90;
  const exportShadow = Number(searchParams.get("shadow") ?? 5);
  const exportCount = Math.min(
    100,
    Math.max(1, Number(searchParams.get("count")) || 1)
  );

  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const cursorRef = useRef(null);
  const drawingRef = useRef(false);
  const panRef = useRef(null);
  const pointsRef = useRef([]);
  const lastPointRef = useRef(null);
  const maskImageRef = useRef(null);
  const originalImageRef = useRef(null);
  const previewUrlRef = useRef("");
  const initialPreviewRef = useRef(false);

  const [imageUrl, setImageUrl] = useState("");
  const [maskUrl, setMaskUrl] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");

  const [loading, setLoading] = useState(true);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [error, setError] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [success, setSuccess] = useState("");

  const [tool, setTool] = useState("remove");
  const [brushSize, setBrushSize] = useState(30);

  const [strokePreview, setStrokePreview] = useState([]);

  // UI only
  const [view, setView] = useState("edit");
  const [zoom, setZoom] = useState(1);
  const [resultMode, setResultMode] = useState("result");
  const [strokeCount, setStrokeCount] = useState(0);

  previewUrlRef.current = previewUrl;

  const token = () => localStorage.getItem("pixora_token");

  const loadMask = useCallback(async () => {
    const authToken = token();

    const response = await fetch(`${API}/api/masks/${maskId}`, {
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    });

    if (!response.ok) {
      throw new Error("Updated mask could not be loaded.");
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);

    setMaskUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return url;
    });
  }, [maskId]);

  const generatePreview = useCallback(async () => {
    const authToken = token();

    if (!authToken) {
      router.replace("/login");
      return;
    }

    setPreviewLoading(true);
    setPreviewError("");

    try {
      const response = await fetch(`${API}/api/masks/preview`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          image_id: imageId,
          mask_id: maskId,
        }),
      });

      if (!response.ok) {
        throw new Error("Preview could not be generated.");
      }

      const blob = await response.blob();

      if (!blob.type.includes("image/")) {
        throw new Error("Invalid preview received.");
      }

      const url = URL.createObjectURL(blob);

      setPreviewUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return url;
      });
    } catch (err) {
      setPreviewError(err.message);
    } finally {
      setPreviewLoading(false);
    }
  }, [imageId, maskId, router]);

  // LOAD ORIGINAL IMAGE AND MASK
  useEffect(() => {
    let cancelled = false;
    let originalUrl = "";
    let initialMaskUrl = "";

    async function loadImages() {
      try {
        const authToken = token();

        if (!authToken) {
          router.replace("/login");
          return;
        }

        if (
          !imageId ||
          !maskId ||
          !Number.isInteger(width) ||
          !Number.isInteger(height) ||
          width <= 0 ||
          height <= 0
        ) {
          throw new Error("Invalid editor information.");
        }

        const headers = {
          Authorization: `Bearer ${authToken}`,
        };

        const [originalResponse, maskResponse] = await Promise.all([
          fetch(`${API}/api/images/original/${imageId}`, { headers }),
          fetch(`${API}/api/masks/${maskId}`, { headers }),
        ]);

        if (!originalResponse.ok || !maskResponse.ok) {
          throw new Error("Image or mask could not be loaded.");
        }

        const [originalBlob, maskBlob] = await Promise.all([
          originalResponse.blob(),
          maskResponse.blob(),
        ]);

        originalUrl = URL.createObjectURL(originalBlob);
        initialMaskUrl = URL.createObjectURL(maskBlob);

        if (!cancelled) {
          setImageUrl(originalUrl);
          setMaskUrl(initialMaskUrl);
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadImages();

    return () => {
      cancelled = true;
      if (originalUrl) URL.revokeObjectURL(originalUrl);
      if (initialMaskUrl) URL.revokeObjectURL(initialMaskUrl);
    };
  }, [imageId, maskId, width, height, router]);

  // Show the final preview right away (not only after the first stroke).
  useEffect(() => {
    if (!imageUrl || !maskUrl || initialPreviewRef.current) return;

    initialPreviewRef.current = true;
    generatePreview();
  }, [imageUrl, maskUrl, generatePreview]);

  // Release the preview URL when leaving the editor.
  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  // Success messages disappear on their own.
  useEffect(() => {
    if (!success) return;

    const timer = setTimeout(() => setSuccess(""), 3200);
    return () => clearTimeout(timer);
  }, [success]);

  // Warn before leaving while something is being saved / exported.
  useEffect(() => {
    if (!saving && !exporting) return;

    function warn(e) {
      e.preventDefault();
      e.returnValue = "";
    }

    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saving, exporting]);

  // DRAW LIVE WHITE BACKGROUND PREVIEW
  useEffect(() => {
    if (!imageUrl || !maskUrl || !canvasRef.current) return;

    let cancelled = false;

    const original = new window.Image();
    const mask = new window.Image();

    original.onload = () => {
      mask.onload = () => {
        if (cancelled || !canvasRef.current) return;

        const canvas = canvasRef.current;
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");

        // Step 1: Original product image
        const productCanvas = document.createElement("canvas");
        productCanvas.width = width;
        productCanvas.height = height;

        const productCtx = productCanvas.getContext("2d", {
          willReadFrequently: true,
        });

        productCtx.drawImage(original, 0, 0, width, height);

        // Step 2: Convert grayscale mask into transparency
        const maskCanvas = document.createElement("canvas");
        maskCanvas.width = width;
        maskCanvas.height = height;

        const maskCtx = maskCanvas.getContext("2d", {
          willReadFrequently: true,
        });

        maskCtx.drawImage(mask, 0, 0, width, height);

        const maskData = maskCtx.getImageData(
          0, 0, width, height
        );

        for (let i = 0; i < maskData.data.length; i += 4) {
          const maskValue = maskData.data[i];

          maskData.data[i] = 255;
          maskData.data[i + 1] = 255;
          maskData.data[i + 2] = 255;
          maskData.data[i + 3] = maskValue;
        }

        maskCtx.putImageData(maskData, 0, 0);

        // Step 3: Keep only the product
        productCtx.globalCompositeOperation = "destination-in";
        productCtx.drawImage(maskCanvas, 0, 0);
        productCtx.globalCompositeOperation = "source-over";

        // Step 4: Show product on pure white background
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(productCanvas, 0, 0);

        originalImageRef.current = original;
        maskImageRef.current = mask;
      };

      mask.onerror = () => {
        if (!cancelled) setError("Mask image could not be loaded.");
      };

      mask.src = maskUrl;
    };

    original.onerror = () => {
      if (!cancelled) setError("Original image could not be loaded.");
    };

    original.src = imageUrl;

    return () => {
      cancelled = true;
    };
  }, [imageUrl, maskUrl, width, height]);

  // ---------- keyboard shortcuts ----------
  useEffect(() => {
    function onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target;
      if (
        target &&
        (target.tagName === "INPUT" && target.type !== "range")
      ) {
        return;
      }

      if (saving) return;

      const key = e.key.toLowerCase();

      if (key === "e") setTool("remove");
      else if (key === "b") setTool("restore");
      else if (key === "h") setTool("pan");
      else if (e.key === "[") setBrushSize((s) => Math.max(5, s - 5));
      else if (e.key === "]") setBrushSize((s) => Math.min(200, s + 5));
      else if (e.key === "+" || e.key === "=") changeZoom(1);
      else if (e.key === "-") changeZoom(-1);
      else if (e.key === "0") setZoom(1);
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving]);

  function changeZoom(direction) {
    setZoom((current) => {
      const index = ZOOM_LEVELS.indexOf(current);
      const next = Math.min(
        ZOOM_LEVELS.length - 1,
        Math.max(0, index + direction)
      );

      return ZOOM_LEVELS[next];
    });
  }

  function getCanvasPoint(event) {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    return [
      Math.max(0, Math.min(width - 1,
        Math.round((event.clientX - rect.left) * scaleX))),
      Math.max(0, Math.min(height - 1,
        Math.round((event.clientY - rect.top) * scaleY))),
    ];
  }

  function drawStroke(points, action) {
    const canvas = canvasRef.current;
    if (!canvas || points.length === 0) return;

    const ctx = canvas.getContext("2d");

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = brushSize;

    ctx.strokeStyle =
      action === "remove"
        ? "rgba(255, 40, 40, 0.8)"
        : "rgba(40, 220, 120, 0.8)";

    ctx.fillStyle = ctx.strokeStyle;

    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0][0], points[0][1], brushSize / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);

      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i][0], points[i][1]);
      }

      ctx.stroke();
    }

    ctx.restore();
  }

  // Round brush outline that follows the pointer (shows the real brush size).
  function updateCursor(event) {
    const el = cursorRef.current;
    const canvas = canvasRef.current;

    if (!el || !canvas) return;

    if (tool === "pan" || event.pointerType === "touch") {
      el.style.display = "none";
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const scale = rect.width / canvas.width;
    const size = Math.max(6, brushSize * scale);

    el.style.display = "block";
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;
    el.style.left = `${event.clientX}px`;
    el.style.top = `${event.clientY}px`;
  }

  function hideCursor() {
    if (cursorRef.current) cursorRef.current.style.display = "none";
  }

  function handlePointerDown(event) {
    if (saving || loading) return;

    if (event.pointerType === "mouse" && event.button !== 0) return;

    // MOVE tool: drag to scroll around when zoomed in.
    if (tool === "pan") {
      if (event.pointerType === "touch") return; // native touch scrolling

      const wrap = wrapRef.current;
      if (!wrap) return;

      event.currentTarget.setPointerCapture(event.pointerId);

      panRef.current = {
        x: event.clientX,
        y: event.clientY,
        left: wrap.scrollLeft,
        top: wrap.scrollTop,
      };

      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);

    drawingRef.current = true;

    const point = getCanvasPoint(event);

    pointsRef.current = [point];
    lastPointRef.current = point;

    drawStroke([point], tool);
  }

  function handlePointerMove(event) {
    updateCursor(event);

    if (panRef.current && wrapRef.current) {
      wrapRef.current.scrollLeft =
        panRef.current.left - (event.clientX - panRef.current.x);
      wrapRef.current.scrollTop =
        panRef.current.top - (event.clientY - panRef.current.y);
      return;
    }

    if (!drawingRef.current) return;

    event.preventDefault();

    const point = getCanvasPoint(event);
    const previous = lastPointRef.current;

    if (
      previous &&
      previous[0] === point[0] &&
      previous[1] === point[1]
    ) {
      return;
    }

    pointsRef.current.push(point);
    lastPointRef.current = point;

    drawStroke(
      [pointsRef.current[pointsRef.current.length - 2], point],
      tool
    );
  }

  async function handlePointerUp(event) {
    if (panRef.current) {
      panRef.current = null;
      return;
    }

    if (!drawingRef.current) return;

    drawingRef.current = false;

    const points = pointsRef.current;

    pointsRef.current = [];
    lastPointRef.current = null;

    if (!points.length) return;

    await saveBrushStroke(points);
  }

  async function saveBrushStroke(points) {
    setSaving(true);
    setSuccess("");
    setError("");

    try {
      const authToken = token();

      const response = await fetch(`${API}/api/masks/brush`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          mask_id: maskId,
          points,
          brush_size: brushSize,
          action: tool,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Brush stroke failed.");
      }

      await loadMask();
      await generatePreview();

      setStrokeCount((n) => n + 1);

      setSuccess(
        `${tool === "remove" ? "Remove" : "Restore"} stroke saved.`
      );
    } catch (err) {
      setError(err.message);
      // Reload mask to discard an unsaved visual stroke.
      try {
        await loadMask();
      } catch {}
    } finally {
      setSaving(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    setError("");
    setSuccess("");

    try {
      const authToken = token();

      const response = await fetch(`${API}/api/masks/export`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          image_id: imageId,
          mask_id: maskId,
          width: exportWidth,
          height: exportHeight,
          format: exportFormat,
          quality: exportQuality,
          shadow: exportShadow,
          count: exportCount,
        }),
      });

      if (!response.ok) {
        let message = "Image export failed.";

        try {
          const data = await response.json();
          message = data.detail || message;
        } catch {}

        throw new Error(message);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);

      const extension = exportCount > 1
        ? "zip"
        : exportFormat.toLowerCase();

      const link = document.createElement("a");
      link.href = url;
      link.download = exportCount > 1
        ? "pixora-products.zip"
        : `pixora-product.${extension}`;

      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(url), 30000);

      setSuccess(
        exportCount > 1
          ? `${exportCount} files exported in ZIP.`
          : "Product image exported successfully."
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  }

  // ---------- LOADING / ERROR SCREENS ----------
  if (loading) {
    return (
      <main className="min-h-screen bg-[#080B14] text-white flex flex-col items-center justify-center gap-4">
        <div className="h-12 w-12 rounded-xl bg-purple-600 flex items-center justify-center">
          <Sparkles size={25} />
        </div>

        <LoaderCircle className="animate-spin text-purple-400" size={28} />

        <p className="text-sm text-gray-400">Loading your image and AI mask...</p>
      </main>
    );
  }

  if (error && !imageUrl) {
    return (
      <main className="min-h-screen bg-[#080B14] text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111624] border border-white/10 rounded-2xl p-8 text-center">
          <div className="mx-auto h-12 w-12 rounded-full bg-red-500/10 flex items-center justify-center mb-4">
            <AlertCircle className="text-red-400" size={24} />
          </div>

          <h1 className="text-lg font-bold">Editor could not open</h1>

          <p className="text-red-300 text-sm mt-3">{error}</p>

          <button
            onClick={() => router.push("/")}
            className="w-full mt-6 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 font-semibold"
          >
            Back to Dashboard
          </button>
        </div>
      </main>
    );
  }

  const activeTool = TOOLS.find((t) => t.id === tool) || TOOLS[0];

  const canvasStyle =
    zoom === 1
      ? { width: "auto", maxWidth: "100%", maxHeight: "72vh" }
      : { width: `${zoom * 100}%`, maxWidth: "none", maxHeight: "none", height: "auto" };

  const card = "rounded-2xl border border-white/10 bg-[#111624] p-4 sm:p-5";

  const tabs = [
    { id: "edit", label: "Edit", icon: Brush },
    { id: "mask", label: "Mask", icon: Layers },
    { id: "result", label: "Result", icon: Sparkles },
  ];

  const exportButtonLabel = exporting
    ? "Exporting..."
    : exportCount > 1
      ? `Download ZIP (${exportCount})`
      : "Export Image";

  return (
    <main className="min-h-screen bg-[#080B14] text-white">
      {/* BRUSH OUTLINE (follows the pointer) */}
      <div
        ref={cursorRef}
        aria-hidden="true"
        className={`fixed z-50 pointer-events-none rounded-full border-2 -translate-x-1/2 -translate-y-1/2 ${activeTool.ring}`}
        style={{ display: "none" }}
      />

      {/* HEADER */}
      <header className="sticky top-0 z-30 bg-[#080B14]/85 backdrop-blur border-b border-white/10 px-3 sm:px-6 py-3 flex items-center justify-between gap-3">
        <button
          onClick={() => router.push("/")}
          className="flex items-center gap-2 text-sm text-gray-300 hover:text-white px-2 py-1.5 rounded-lg hover:bg-white/5"
        >
          <ArrowLeft size={18} />
          <span className="hidden sm:inline">Back to Dashboard</span>
          <span className="sm:hidden">Back</span>
        </button>

        <h1 className="font-bold text-base sm:text-lg text-center">
          Pixora Studio <span className="text-purple-400">Editor</span>
        </h1>

        <div className="flex items-center gap-2 min-w-0">
          {saving ? (
            <span className="flex items-center gap-2 text-xs text-purple-200 bg-purple-500/15 border border-purple-500/30 rounded-full px-3 py-1.5">
              <LoaderCircle className="animate-spin" size={13} />
              <span className="hidden sm:inline">Saving stroke...</span>
            </span>
          ) : strokeCount > 0 ? (
            <span className="flex items-center gap-2 text-xs text-green-300 bg-green-500/10 border border-green-500/20 rounded-full px-3 py-1.5">
              <CheckCircle2 size={13} />
              <span className="hidden sm:inline">
                {strokeCount} {strokeCount === 1 ? "stroke" : "strokes"} saved
              </span>
              <span className="sm:hidden">{strokeCount}</span>
            </span>
          ) : null}

          <span className="hidden md:inline text-xs text-gray-500 whitespace-nowrap">
            Original {width} × {height}
          </span>
        </div>
      </header>

      <div className="max-w-[1500px] mx-auto p-3 sm:p-5 lg:p-6 pb-32 lg:pb-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-5">
        {/* ================= MAIN AREA ================= */}
        <section className="space-y-5 min-w-0">
          {/* MOBILE TABS */}
          <div className="lg:hidden grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#111624] border border-white/10">
            {tabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setView(id)}
                aria-pressed={view === id}
                className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition ${
                  view === id
                    ? "bg-purple-600 text-white"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                <Icon size={16} />
                {label}
                {id === "result" && previewLoading && (
                  <LoaderCircle className="animate-spin" size={13} />
                )}
              </button>
            ))}
          </div>

          {/* ---------- EDIT CANVAS ---------- */}
          <div className={`${view === "edit" ? "block" : "hidden"} lg:block ${card}`}>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-semibold">Mask Brush Editor</h2>

                <p className="text-xs text-gray-400 mt-1">
                  <span className="text-red-300">Red</span> removes background,{" "}
                  <span className="text-green-300">green</span> restores the product.
                  Every stroke saves automatically.
                </p>
              </div>

              {/* ZOOM CONTROLS */}
              <div className="flex items-center gap-1 rounded-xl bg-[#0B101D] border border-white/10 p-1">
                <button
                  onClick={() => changeZoom(-1)}
                  disabled={zoom === ZOOM_LEVELS[0]}
                  aria-label="Zoom out"
                  className="p-2 rounded-lg hover:bg-white/10 disabled:opacity-30"
                >
                  <ZoomOut size={16} />
                </button>

                <button
                  onClick={() => setZoom(1)}
                  aria-label="Fit to screen"
                  className="min-w-[56px] px-2 py-1.5 rounded-lg hover:bg-white/10 text-xs font-semibold"
                >
                  {zoom === 1 ? "Fit" : `${Math.round(zoom * 100)}%`}
                </button>

                <button
                  onClick={() => changeZoom(1)}
                  disabled={zoom === ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                  aria-label="Zoom in"
                  className="p-2 rounded-lg hover:bg-white/10 disabled:opacity-30"
                >
                  <ZoomIn size={16} />
                </button>

                <button
                  onClick={() => setZoom(1)}
                  disabled={zoom === 1}
                  aria-label="Reset zoom"
                  className="p-2 rounded-lg hover:bg-white/10 disabled:opacity-30"
                >
                  <Maximize2 size={15} />
                </button>
              </div>
            </div>

            <div className="relative rounded-xl bg-[#080B14] border border-white/5">
              <div
                ref={wrapRef}
                className="flex overflow-auto max-h-[72vh] p-2 sm:p-4 rounded-xl"
              >
                <canvas
                  ref={canvasRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onPointerEnter={updateCursor}
                  onPointerLeave={hideCursor}
                  className={`m-auto shrink-0 rounded-md shadow-2xl shadow-black/50 ${
                    tool === "pan"
                      ? "cursor-grab active:cursor-grabbing touch-pan-x touch-pan-y"
                      : "cursor-none touch-none"
                  }`}
                  style={canvasStyle}
                />
              </div>

              {saving && (
                <div className="absolute inset-x-0 top-3 flex justify-center pointer-events-none">
                  <span className="flex items-center gap-2 text-xs bg-black/75 border border-white/10 rounded-full px-3 py-1.5">
                    <LoaderCircle className="animate-spin text-purple-300" size={14} />
                    Applying your stroke...
                  </span>
                </div>
              )}
            </div>

            {zoom > 1 && tool !== "pan" && (
              <p className="text-xs text-gray-500 mt-3">
                Zoomed in. Switch to the Move tool (H) to drag around the image.
              </p>
            )}
          </div>

          {/* ---------- MASK + RESULT ---------- */}
          <div className="grid gap-5 xl:grid-cols-2">
            {/* MASK */}
            <div className={`${view === "mask" ? "block" : "hidden"} lg:block ${card}`}>
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="font-semibold">AI Mask</h2>

                  <p className="text-xs text-gray-400 mt-1">
                    White keeps the product · Black removes the background
                  </p>
                </div>

                <ScanEye className="text-purple-400 shrink-0" size={20} />
              </div>

              <div className="min-h-[200px] bg-black rounded-xl p-3 flex items-center justify-center">
                {maskUrl && (
                  <img
                    src={maskUrl}
                    alt="Current grayscale mask"
                    className="max-w-full max-h-[420px] object-contain"
                  />
                )}
              </div>
            </div>

            {/* RESULT */}
            <div
              className={`${view === "result" ? "block" : "hidden"} lg:block rounded-2xl border border-green-500/20 bg-[#111624] p-4 sm:p-5`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="font-semibold">Final Preview</h2>

                  <p className="text-xs text-gray-400 mt-1">
                    Product on a pure white background
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex rounded-lg bg-[#0B101D] border border-white/10 p-0.5 text-xs font-semibold">
                    {[
                      ["result", "Result"],
                      ["original", "Original"],
                    ].map(([id, label]) => (
                      <button
                        key={id}
                        onClick={() => setResultMode(id)}
                        aria-pressed={resultMode === id}
                        className={`px-3 py-1.5 rounded-md transition ${
                          resultMode === id
                            ? "bg-green-600 text-white"
                            : "text-gray-400 hover:text-white"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <button
                    onClick={generatePreview}
                    disabled={saving || previewLoading}
                    aria-label="Refresh preview"
                    className="p-2 rounded-lg bg-[#0B101D] border border-white/10 hover:bg-white/10 disabled:opacity-40"
                  >
                    <RotateCcw
                      size={15}
                      className={previewLoading ? "animate-spin" : ""}
                    />
                  </button>
                </div>
              </div>

              <div className="min-h-[200px] flex items-center justify-center bg-white rounded-xl p-3 relative">
                {resultMode === "original" && imageUrl && (
                  <img
                    src={imageUrl}
                    alt="Original product"
                    className="max-w-full max-h-[420px] object-contain"
                  />
                )}

                {resultMode === "result" && previewUrl && (
                  <img
                    src={previewUrl}
                    alt="White background product preview"
                    className={`max-w-full max-h-[420px] object-contain transition-opacity ${
                      previewLoading ? "opacity-40" : "opacity-100"
                    }`}
                  />
                )}

                {resultMode === "result" && previewLoading && (
                  <LoaderCircle
                    className="animate-spin text-gray-700 absolute"
                    size={30}
                  />
                )}

                {resultMode === "result" &&
                  !previewUrl &&
                  !previewLoading &&
                  !previewError && (
                    <p className="text-sm text-gray-500">
                      Your preview will appear here.
                    </p>
                  )}

                {resultMode === "result" && previewError && (
                  <p className="text-red-600 text-sm text-center">{previewError}</p>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ================= SIDEBAR ================= */}
        <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
          {/* TOOLS (desktop - on mobile they live in the bottom bar) */}
          <div className={`hidden lg:block ${card}`}>
            <h2 className="font-semibold mb-4">Mask Tools</h2>

            <div className="space-y-2">
              {TOOLS.map(({ id, label, key, icon: Icon, active, hint }) => (
                <button
                  key={id}
                  onClick={() => setTool(id)}
                  disabled={saving}
                  aria-pressed={tool === id}
                  title={hint}
                  className={`w-full px-4 py-3 rounded-xl border flex items-center gap-3 text-left transition disabled:opacity-60 ${
                    tool === id
                      ? active
                      : "border-white/10 bg-white/5 text-gray-300 hover:bg-white/10"
                  }`}
                >
                  <Icon size={19} />

                  <span className="flex-1">
                    <span className="block text-sm font-semibold">{label}</span>
                    <span className="block text-[11px] opacity-70">{hint}</span>
                  </span>

                  <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-black/30 border border-white/10">
                    {key}
                  </kbd>
                </button>
              ))}
            </div>

            <div className="mt-6">
              <div className="flex items-center justify-between mb-3">
                <label htmlFor="brush-size" className="text-sm text-gray-300">
                  Brush Size
                </label>

                <span className="text-sm text-purple-400 font-semibold">
                  {brushSize}px
                </span>
              </div>

              <input
                id="brush-size"
                type="range"
                min="5"
                max="200"
                value={brushSize}
                disabled={saving}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="w-full accent-purple-500"
              />

              <div className="grid grid-cols-4 gap-2 mt-3">
                {BRUSH_PRESETS.map((size) => (
                  <button
                    key={size}
                    onClick={() => setBrushSize(size)}
                    disabled={saving}
                    className={`py-2 rounded-lg border text-xs font-semibold transition ${
                      brushSize === size
                        ? "bg-purple-600 border-purple-500"
                        : "bg-[#0B101D] border-white/10 text-gray-400 hover:border-white/25"
                    }`}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* EXPORT */}
          <div className={card}>
            <h2 className="font-semibold mb-4">Export</h2>

            <div className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-400">Dimensions</span>
                <span>{exportWidth} × {exportHeight}</span>
              </div>

              <div className="flex justify-between">
                <span className="text-gray-400">Format</span>
                <span>
                  {exportFormat}
                  {exportFormat.toUpperCase() !== "PNG" ? ` · ${exportQuality}%` : ""}
                </span>
              </div>

              <div className="flex justify-between">
                <span className="text-gray-400">Shadow</span>
                <span>{exportShadow}%</span>
              </div>

              <div className="flex justify-between">
                <span className="text-gray-400">Files</span>
                <span>
                  {exportCount}
                  {exportCount > 1 ? " (ZIP)" : ""}
                </span>
              </div>
            </div>

            <button
              onClick={handleExport}
              disabled={saving || exporting || previewLoading}
              className="w-full mt-5 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 font-semibold transition"
            >
              {exporting ? (
                <LoaderCircle className="animate-spin" size={18} />
              ) : (
                <Download size={18} />
              )}
              {exportButtonLabel}
            </button>

            <p className="text-xs text-gray-500 mt-4">
              Your original upload is never changed. Editing only affects the separate mask.
            </p>
          </div>

          {/* SHORTCUTS (desktop) */}
          <details className="hidden lg:block rounded-2xl border border-white/10 bg-[#111624] p-4 text-sm">
            <summary className="cursor-pointer font-semibold select-none">
              Keyboard shortcuts
            </summary>

            <ul className="mt-4 space-y-2 text-xs text-gray-400">
              {[
                ["E", "Remove brush"],
                ["B", "Restore brush"],
                ["H", "Move tool"],
                ["[  ]", "Smaller / larger brush"],
                ["+  −", "Zoom in / out"],
                ["0", "Fit to screen"],
              ].map(([key, text]) => (
                <li key={text} className="flex items-center justify-between">
                  <span>{text}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-black/30 border border-white/10 text-[10px] text-gray-300">
                    {key}
                  </kbd>
                </li>
              ))}
            </ul>
          </details>
        </aside>
      </div>

      {/* ================= MOBILE TOOL BAR ================= */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-white/10 bg-[#0B101D]/95 backdrop-blur px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-2">
          {TOOLS.map(({ id, label, icon: Icon, active }) => (
            <button
              key={id}
              onClick={() => {
                setTool(id);
                setView("edit");
              }}
              disabled={saving}
              aria-label={label}
              aria-pressed={tool === id}
              className={`h-11 w-11 shrink-0 rounded-xl border flex items-center justify-center transition disabled:opacity-60 ${
                tool === id
                  ? active
                  : "border-white/10 bg-white/5 text-gray-400"
              }`}
            >
              <Icon size={19} />
            </button>
          ))}

          <input
            type="range"
            min="5"
            max="200"
            value={brushSize}
            disabled={saving}
            aria-label="Brush size"
            onChange={(e) => setBrushSize(Number(e.target.value))}
            className="flex-1 min-w-0 accent-purple-500"
          />

          <span className="w-9 text-right text-xs text-purple-300 font-semibold shrink-0">
            {brushSize}
          </span>

          <button
            onClick={handleExport}
            disabled={saving || exporting || previewLoading}
            aria-label={exportButtonLabel}
            className="h-11 w-11 shrink-0 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 flex items-center justify-center"
          >
            {exporting ? (
              <LoaderCircle className="animate-spin" size={19} />
            ) : (
              <Download size={19} />
            )}
          </button>
        </div>
      </div>

      {/* ================= TOASTS ================= */}
      <div
        aria-live="polite"
        className="fixed z-50 left-3 right-3 bottom-24 lg:bottom-6 lg:left-1/2 lg:right-auto lg:-translate-x-1/2 lg:w-auto flex flex-col items-center gap-2 pointer-events-none"
      >
        {success && (
          <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-green-500/30 bg-green-500/15 backdrop-blur px-4 py-3 text-sm text-green-200 shadow-xl">
            <CheckCircle2 size={17} />
            {success}
          </div>
        )}

        {error && (
          <div className="pointer-events-auto flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/15 backdrop-blur px-4 py-3 text-sm text-red-200 shadow-xl max-w-md">
            <AlertCircle size={17} className="mt-0.5 shrink-0" />

            <span className="flex-1">{error}</span>

            <button
              onClick={() => setError("")}
              aria-label="Dismiss error"
              className="shrink-0 text-red-300 hover:text-white"
            >
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

export default function MaskEditorPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#080B14] text-white flex items-center justify-center">
          <LoaderCircle className="animate-spin text-purple-400" size={30} />
        </main>
      }
    >
      <EditorContent />
    </Suspense>
  );
}