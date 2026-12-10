"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import {
  ImagePlus, Upload, Sparkles, Images, Settings2,
  WandSparkles, Home, Clock, Crown, X, CheckCircle2,
  Download, Lock, Unlock, LogOut, UserRound,
  Trash2, Maximize2, ChevronLeft, ChevronRight,
  Square, RotateCcw, AlertCircle, Info,
  FolderOpen, Search, ArrowLeft, Pencil, Plus,
} from "lucide-react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";
const COUNT_PRESETS = [1, 5, 10, 20, 50, 100];
const PRESET_SIZES = ["500", "800", "1000", "1080", "1254", "2000"];

// =====================================================
// HELPERS
// =====================================================
function formatBytes(bytes) {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}m ${String(r).padStart(2, "0")}s` : `${r}s`;
}

function formatDateTime(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";

  return d.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function relativeTime(ts) {
  if (!ts) return "—";
  const diff = Math.max(0, Date.now() - ts) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  return `${Math.floor(diff / 86400)} d ago`;
}

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function slugify(text) {
  return (
    String(text || "product")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "product"
  );
}

function triggerDownload(url, filename) {
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

async function makeThumb(file, max = 480) {
  let url = null;

  try {
    url = URL.createObjectURL(file);

    const img = await new Promise((resolve, reject) => {
      const i = new window.Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });

    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");

    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));

    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b || file), "image/jpeg", 0.85)
    );
  } catch {
    return file;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

// =====================================================
// LOCAL LIBRARY (IndexedDB) - projects, images, history
// Everything is stored in the browser, per logged-in user.
// =====================================================
let dbPromise = null;

function getDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      dbPromise = null;
      reject(new Error("Local storage is not available in this browser."));
      return;
    }

    const request = indexedDB.open("pixora_db", 1);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains("projects")) {
        db.createObjectStore("projects", { keyPath: "id" }).createIndex(
          "userKey",
          "userKey"
        );
      }

      if (!db.objectStoreNames.contains("originals")) {
        db.createObjectStore("originals", { keyPath: "projectId" });
      }

      if (!db.objectStoreNames.contains("images")) {
        db.createObjectStore("images", { keyPath: "id" }).createIndex(
          "projectId",
          "projectId"
        );
      }

      if (!db.objectStoreNames.contains("history")) {
        db.createObjectStore("history", { keyPath: "id" }).createIndex(
          "userKey",
          "userKey"
        );
      }
    };

    request.onsuccess = () => resolve(request.result);

    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function dbPut(store, value) {
  const db = await getDB();
  const transaction = db.transaction(store, "readwrite");
  const done = transactionDone(transaction);

  transaction.objectStore(store).put(value);

  return done;
}

async function dbGet(store, key) {
  const db = await getDB();

  return requestToPromise(db.transaction(store).objectStore(store).get(key));
}

async function dbDelete(store, key) {
  const db = await getDB();
  const transaction = db.transaction(store, "readwrite");
  const done = transactionDone(transaction);

  transaction.objectStore(store).delete(key);

  return done;
}

async function dbGetAll(store, indexName, key) {
  const db = await getDB();

  return requestToPromise(
    db.transaction(store).objectStore(store).index(indexName).getAll(key)
  );
}

async function dbGetAllKeys(store, indexName, key) {
  const db = await getDB();

  return requestToPromise(
    db.transaction(store).objectStore(store).index(indexName).getAllKeys(key)
  );
}

async function dbDeleteByIndex(store, indexName, key) {
  const db = await getDB();
  const transaction = db.transaction(store, "readwrite");
  const done = transactionDone(transaction);
  const objectStore = transaction.objectStore(store);

  const cursorRequest = objectStore
    .index(indexName)
    .openKeyCursor(IDBKeyRange.only(key));

  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;

    if (cursor) {
      objectStore.delete(cursor.primaryKey);
      cursor.continue();
    }
  };

  return done;
}

async function deleteProjectEverywhere(projectId) {
  await dbDeleteByIndex("images", "projectId", projectId);
  await dbDelete("originals", projectId);
  await dbDelete("projects", projectId);
}

// =====================================================
// SMALL SHARED UI
// =====================================================
function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }) {
  return (
    <div
      className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-[#111624] border border-white/10 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-semibold text-lg">{title}</h3>

        <p className="text-sm text-gray-400 mt-2">{message}</p>

        <div className="flex gap-3 mt-6">
          <button
            onClick={onCancel}
            className="flex-1 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm font-semibold"
          >
            Cancel
          </button>

          <button
            onClick={onConfirm}
            className="flex-1 py-3 rounded-xl bg-red-600 hover:bg-red-500 text-sm font-semibold"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function Lightbox({ lightbox, setLightbox }) {
  const items = lightbox?.items || [];
  const index = lightbox?.index ?? 0;
  const item = items[index];

  useEffect(() => {
    if (!lightbox) return;

    function onKey(e) {
      if (e.key === "Escape") setLightbox(null);

      if (e.key === "ArrowLeft") {
        setLightbox((l) =>
          l ? { ...l, index: (l.index - 1 + l.items.length) % l.items.length } : l
        );
      }

      if (e.key === "ArrowRight") {
        setLightbox((l) =>
          l ? { ...l, index: (l.index + 1) % l.items.length } : l
        );
      }
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox, setLightbox]);

  if (!item) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/90 backdrop-blur-sm flex flex-col"
      onClick={() => setLightbox(null)}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex items-center justify-between gap-3 p-3 sm:p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <p className="text-sm font-semibold truncate">{item.filename}</p>
          <p className="text-xs text-gray-400">
            {index + 1} of {items.length}
            {item.seed ? ` · Seed ${item.seed}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={item.url}
            download={item.filename}
            className="flex items-center gap-2 px-3 sm:px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-xs font-semibold"
          >
            <Download size={15} />
            <span className="hidden sm:inline">Download</span>
          </a>

          <button
            onClick={() => setLightbox(null)}
            aria-label="Close preview"
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="relative flex-1 min-h-0 flex items-center justify-center px-2 sm:px-16 pb-4">
        {items.length > 1 && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              setLightbox({ ...lightbox, index: (index - 1 + items.length) % items.length });
            }}
            aria-label="Previous image"
            className="absolute left-2 sm:left-4 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/80 border border-white/10"
          >
            <ChevronLeft size={22} />
          </button>
        )}

        <img
          src={item.url}
          alt={item.filename}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full object-contain bg-white rounded-lg"
        />

        {items.length > 1 && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              setLightbox({ ...lightbox, index: (index + 1) % items.length });
            }}
            aria-label="Next image"
            className="absolute right-2 sm:right-4 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/80 border border-white/10"
          >
            <ChevronRight size={22} />
          </button>
        )}
      </div>
    </div>
  );
}

function Spinner() {
  return (
    <div className="flex justify-center py-20">
      <div className="h-7 w-7 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

function EmptyState({ icon: Icon, title, text, actionLabel, onAction }) {
  return (
    <div className="text-center py-16 px-4 rounded-2xl border border-dashed border-white/10 bg-[#111624]">
      <Icon size={38} className="mx-auto text-gray-600" />

      <p className="font-semibold mt-4">{title}</p>

      <p className="text-sm text-gray-500 mt-2 max-w-sm mx-auto">{text}</p>

      {actionLabel && (
        <button
          onClick={onAction}
          className="mt-6 inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-sm font-semibold"
        >
          <Plus size={16} />
          {actionLabel}
        </button>
      )}
    </div>
  );
}

// =====================================================
// MY PROJECTS
// =====================================================
function ProjectsView({
  userKey,
  openProjectId,
  setOpenProjectId,
  onReuse,
  onGoStudio,
  pushToast,
  setLightbox,
}) {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const [thumbs, setThumbs] = useState({});
  const [detailImages, setDetailImages] = useState([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [confirm, setConfirm] = useState(null);
  const [nameDraft, setNameDraft] = useState("");
  const [storageInfo, setStorageInfo] = useState(null);

  async function loadProjects() {
    try {
      const list = await dbGetAll("projects", "userKey", userKey);
      setProjects(list);
    } catch (error) {
      pushToast("error", error?.message || "Unable to load your projects.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProjects();

    if (navigator.storage?.estimate) {
      navigator.storage
        .estimate()
        .then((e) => setStorageInfo({ usage: e.usage, quota: e.quota }))
        .catch(() => { });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKey]);

  // Thumbnail URLs for the project grid.
  useEffect(() => {
    const map = {};

    projects.forEach((p) => {
      if (p.thumb) map[p.id] = URL.createObjectURL(p.thumb);
    });

    setThumbs(map);

    return () => {
      Object.values(map).forEach((u) => URL.revokeObjectURL(u));
    };
  }, [projects]);

  const openProject = projects.find((p) => p.id === openProjectId) || null;

  // If the project we were asked to open does not exist (anymore), go back to the list.
  useEffect(() => {
    if (!loading && openProjectId && !openProject) {
      setOpenProjectId(null);
    }
  }, [loading, openProjectId, openProject, setOpenProjectId]);

  useEffect(() => {
    setNameDraft(openProject?.name || "");
  }, [openProject?.id, openProject?.name]);

  // Load generated images for the open project.
  useEffect(() => {
    if (!openProjectId) {
      setDetailImages([]);
      return;
    }

    let active = true;
    const urls = [];

    setDetailImages([]);
    setDetailLoading(true);

    (async () => {
      try {
        const images = await dbGetAll("images", "projectId", openProjectId);

        images.sort((a, b) => a.createdAt - b.createdAt || a.index - b.index);

        const withUrls = images.map((img) => {
          const url = URL.createObjectURL(img.blob);
          urls.push(url);
          return { ...img, url };
        });

        if (active) {
          setDetailImages(withUrls);
        } else {
          urls.forEach((u) => URL.revokeObjectURL(u));
        }
      } catch (error) {
        if (active) {
          pushToast("error", error?.message || "Unable to load project images.");
        }
      } finally {
        if (active) setDetailLoading(false);
      }
    })();

    return () => {
      active = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openProjectId, reloadKey]);

  // Group images by generation run.
  const runs = useMemo(() => {
    const map = new Map();

    detailImages.forEach((img) => {
      if (!map.has(img.runId)) {
        map.set(img.runId, {
          runId: img.runId,
          createdAt: img.createdAt,
          width: img.width,
          height: img.height,
          format: img.format,
          images: [],
        });
      }

      map.get(img.runId).images.push(img);
    });

    const list = Array.from(map.values());

    list.forEach((r) => r.images.sort((a, b) => a.index - b.index));
    list.sort((a, b) => b.createdAt - a.createdAt);

    return list;
  }, [detailImages]);

  const orderedImages = useMemo(() => runs.flatMap((r) => r.images), [runs]);

  const visibleProjects = useMemo(() => {
    const q = query.trim().toLowerCase();

    const list = projects.filter((p) => !q || p.name.toLowerCase().includes(q));

    list.sort((a, b) => {
      if (sort === "oldest") return a.createdAt - b.createdAt;
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "images") return (b.imageCount || 0) - (a.imageCount || 0);
      return b.updatedAt - a.updatedAt;
    });

    return list;
  }, [projects, query, sort]);

  const totalImages = projects.reduce((sum, p) => sum + (p.imageCount || 0), 0);

  async function renameProject() {
    if (!openProject) return;

    const trimmed = nameDraft.trim().slice(0, 60);

    if (!trimmed) {
      setNameDraft(openProject.name);
      return;
    }

    if (trimmed === openProject.name) return;

    try {
      const updated = { ...openProject, name: trimmed, updatedAt: Date.now() };

      await dbPut("projects", updated);

      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      pushToast("success", "Project renamed.");
    } catch {
      pushToast("error", "Unable to rename this project.");
    }
  }

  async function handleConfirm() {
    if (!confirm) return;

    const target = confirm;
    setConfirm(null);

    try {
      if (target.kind === "project") {
        await deleteProjectEverywhere(target.id);

        setProjects((prev) => prev.filter((p) => p.id !== target.id));

        if (openProjectId === target.id) setOpenProjectId(null);

        pushToast("success", "Project deleted.");
      }

      if (target.kind === "image") {
        await dbDelete("images", target.id);

        if (openProject) {
          const updated = {
            ...openProject,
            imageCount: Math.max(0, (openProject.imageCount || 1) - 1),
          };

          await dbPut("projects", updated);

          setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        }

        setReloadKey((k) => k + 1);
        pushToast("success", "Image deleted.");
      }
    } catch {
      pushToast("error", "Something went wrong while deleting.");
    }
  }

  async function downloadProject() {
    if (!openProject || orderedImages.length === 0) return;

    const slug = slugify(openProject.name);

    for (const img of orderedImages) {
      const ext = (img.format || "jpg").toLowerCase();

      triggerDownload(
        img.url,
        `${slug}-${new Date(img.createdAt).toISOString().slice(0, 10)}-${String(img.index).padStart(3, "0")}.${ext}`
      );

      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  function openLightboxFor(img) {
    const items = orderedImages.map((i) => ({
      url: i.url,
      filename: i.filename,
      seed: i.seed,
    }));

    setLightbox({
      items,
      index: Math.max(0, orderedImages.findIndex((i) => i.id === img.id)),
    });
  }

  const confirmDialog = confirm && (
    <ConfirmDialog
      title={confirm.kind === "project" ? "Delete this project?" : "Delete this image?"}
      message={
        confirm.kind === "project"
          ? `"${confirm.label}" and all of its generated images will be removed from this browser. This cannot be undone.`
          : "This image will be removed from the project. This cannot be undone."
      }
      confirmLabel="Delete"
      onConfirm={handleConfirm}
      onCancel={() => setConfirm(null)}
    />
  );

  if (loading) return <Spinner />;

  // ---------- PROJECT DETAIL ----------
  if (openProject) {
    return (
      <div>
        <button
          onClick={() => setOpenProjectId(null)}
          className="flex items-center gap-2 text-sm text-gray-400 hover:text-white mb-5"
        >
          <ArrowLeft size={16} />
          All projects
        </button>

        <div className="flex flex-col md:flex-row md:items-center gap-5 bg-[#111624] border border-white/10 rounded-2xl p-4 sm:p-5">
          <div className="h-24 w-24 sm:h-28 sm:w-28 shrink-0 rounded-xl overflow-hidden bg-white border border-white/10">
            {thumbs[openProject.id] && (
              <img
                src={thumbs[openProject.id]}
                alt={openProject.name}
                className="h-full w-full object-contain"
              />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Pencil size={15} className="text-gray-500 shrink-0" />

              <input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={renameProject}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                maxLength={60}
                aria-label="Project name"
                className="w-full bg-transparent text-xl font-bold outline-none border-b border-transparent focus:border-purple-500 pb-1"
              />
            </div>

            <p className="text-xs text-gray-500 mt-2">
              {openProject.imageCount || 0} images · {runs.length}{" "}
              {runs.length === 1 ? "run" : "runs"} · Created{" "}
              {formatDateTime(openProject.createdAt)}
            </p>

            <p className="text-xs text-gray-600 mt-1 truncate">
              Original file: {openProject.originalName}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => onReuse(openProject)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-sm font-semibold"
            >
              <Sparkles size={16} />
              Generate more
            </button>

            <button
              onClick={downloadProject}
              disabled={orderedImages.length === 0}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm font-semibold disabled:opacity-40"
            >
              <Download size={16} />
              Download all
            </button>

            <button
              onClick={() =>
                setConfirm({ kind: "project", id: openProject.id, label: openProject.name })
              }
              aria-label="Delete project"
              className="p-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400"
            >
              <Trash2 size={17} />
            </button>
          </div>
        </div>

        {detailLoading ? (
          <Spinner />
        ) : runs.length === 0 ? (
          <div className="mt-6">
            <EmptyState
              icon={Images}
              title="No images in this project yet"
              text="Generate images from this product and they will be saved here automatically."
              actionLabel="Generate images"
              onAction={() => onReuse(openProject)}
            />
          </div>
        ) : (
          <div className="mt-6 space-y-8">
            {runs.map((run) => (
              <section key={run.runId}>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
                  <h3 className="font-semibold text-sm">
                    {dayLabel(run.createdAt)}, {formatTime(run.createdAt)}
                  </h3>

                  <p className="text-xs text-gray-500">
                    {run.images.length} {run.images.length === 1 ? "image" : "images"}
                    {run.width ? ` · ${run.width} × ${run.height} px` : ""}
                    {run.format ? ` · ${run.format}` : ""}
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3 sm:gap-4">
                  {run.images.map((img) => (
                    <div
                      key={img.id}
                      className="group rounded-xl overflow-hidden border border-white/10 bg-[#080B14]"
                    >
                      <div className="relative">
                        <button
                          onClick={() => openLightboxFor(img)}
                          className="block w-full"
                          aria-label={`Open ${img.filename}`}
                        >
                          <img
                            src={img.url}
                            alt={img.filename}
                            loading="lazy"
                            className="w-full aspect-square object-contain bg-white"
                          />
                        </button>

                        <button
                          onClick={() =>
                            setConfirm({ kind: "image", id: img.id, label: img.filename })
                          }
                          aria-label={`Delete ${img.filename}`}
                          className="absolute top-2 right-2 rounded-lg bg-black/70 hover:bg-red-600 p-1.5 text-white lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100 transition"
                        >
                          <X size={14} />
                        </button>
                      </div>

                      <div className="p-2">
                        <p className="text-xs text-gray-300 truncate">{img.filename}</p>

                        <a
                          href={img.url}
                          download={img.filename}
                          className="block text-center text-xs font-semibold bg-purple-600 hover:bg-purple-500 rounded-lg py-2 mt-2"
                        >
                          Download
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {confirmDialog}
      </div>
    );
  }

  // ---------- PROJECT LIST ----------
  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-bold">My Projects</h1>

        <p className="text-gray-400 mt-2 text-sm sm:text-base">
          Every product you generate is saved here, so you can come back and make more.
        </p>
      </div>

      {projects.length === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title="No projects yet"
          text="Upload a product photo and generate your first images. The project is created for you."
          actionLabel="Create a project"
          onAction={onGoStudio}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-5">
            <div className="rounded-2xl bg-[#111624] border border-white/10 p-4">
              <p className="text-xs text-gray-500">Projects</p>
              <p className="text-2xl font-bold mt-1">{projects.length}</p>
            </div>

            <div className="rounded-2xl bg-[#111624] border border-white/10 p-4">
              <p className="text-xs text-gray-500">Saved images</p>
              <p className="text-2xl font-bold mt-1">{totalImages}</p>
            </div>

            <div className="hidden lg:block rounded-2xl bg-[#111624] border border-white/10 p-4">
              <p className="text-xs text-gray-500">Browser storage used</p>
              <p className="text-2xl font-bold mt-1">
                {storageInfo ? formatBytes(storageInfo.usage) : "—"}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 mb-5">
            <div className="relative flex-1">
              <Search
                size={16}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500"
              />

              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search projects"
                className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#111624] border border-white/10 outline-none focus:border-purple-500 text-sm"
              />
            </div>

            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Sort projects"
              className="p-3 rounded-xl bg-[#111624] border border-white/10 outline-none text-sm"
            >
              <option value="recent">Recently updated</option>
              <option value="oldest">Oldest first</option>
              <option value="name">Name (A–Z)</option>
              <option value="images">Most images</option>
            </select>
          </div>

          {visibleProjects.length === 0 ? (
            <p className="text-center text-sm text-gray-500 py-12">
              No project matches "{query}".
            </p>
          ) : (
            <div className="grid grid-cols-1 min-[480px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
              {visibleProjects.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl border border-white/10 bg-[#111624] overflow-hidden flex flex-col"
                >
                  <button
                    onClick={() => setOpenProjectId(p.id)}
                    className="relative block aspect-square bg-white"
                    aria-label={`Open ${p.name}`}
                  >
                    {thumbs[p.id] ? (
                      <img
                        src={thumbs[p.id]}
                        alt={p.name}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <div className="h-full w-full bg-[#0B101D] flex items-center justify-center">
                        <Images className="text-gray-600" />
                      </div>
                    )}

                    <span className="absolute bottom-2 left-2 rounded-md bg-black/70 px-2 py-0.5 text-[11px] text-white">
                      {p.imageCount || 0} images
                    </span>
                  </button>

                  <div className="p-3 flex-1 flex flex-col">
                    <p className="text-sm font-semibold truncate">{p.name}</p>

                    <p className="text-xs text-gray-500 mt-0.5">
                      Updated {relativeTime(p.updatedAt)}
                    </p>

                    <div className="flex gap-2 mt-3">
                      <button
                        onClick={() => setOpenProjectId(p.id)}
                        className="flex-1 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold"
                      >
                        Open
                      </button>

                      <button
                        onClick={() => onReuse(p)}
                        className="flex-1 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-xs font-semibold"
                      >
                        Generate more
                      </button>

                      <button
                        onClick={() =>
                          setConfirm({ kind: "project", id: p.id, label: p.name })
                        }
                        aria-label={`Delete ${p.name}`}
                        className="p-2 rounded-lg text-gray-500 hover:text-red-400 hover:bg-red-500/10"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {confirmDialog}
    </div>
  );
}

// =====================================================
// HISTORY
// =====================================================
const STATUS_STYLES = {
  completed: {
    label: "Completed",
    badge: "bg-green-500/10 text-green-300 border-green-500/20",
  },
  stopped: {
    label: "Stopped",
    badge: "bg-amber-500/10 text-amber-300 border-amber-500/20",
  },
  failed: {
    label: "Failed",
    badge: "bg-red-500/10 text-red-300 border-red-500/20",
  },
};

function HistoryView({ userKey, onOpenProject, onRerun, onGoStudio, pushToast }) {
  const [entries, setEntries] = useState([]);
  const [projectIds, setProjectIds] = useState(new Set());
  const [projectCount, setProjectCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [visible, setVisible] = useState(20);
  const [confirm, setConfirm] = useState(null);

  useEffect(() => {
    let active = true;

    (async () => {
      try {
        const [list, keys] = await Promise.all([
          dbGetAll("history", "userKey", userKey),
          dbGetAllKeys("projects", "userKey", userKey),
        ]);

        list.sort((a, b) => b.createdAt - a.createdAt);

        if (active) {
          setEntries(list);
          setProjectIds(new Set(keys));
          setProjectCount(keys.length);
        }
      } catch (error) {
        if (active) {
          pushToast("error", error?.message || "Unable to load your history.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKey]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();

    return entries.filter(
      (e) =>
        (filter === "all" || e.status === filter) &&
        (!q || (e.projectName || "").toLowerCase().includes(q))
    );
  }, [entries, filter, query]);

  const shown = filtered.slice(0, visible);

  const groups = useMemo(() => {
    const list = [];

    shown.forEach((e) => {
      const label = dayLabel(e.createdAt);
      const last = list[list.length - 1];

      if (last && last.label === label) {
        last.items.push(e);
      } else {
        list.push({ label, items: [e] });
      }
    });

    return list;
  }, [shown]);

  const totalGenerated = entries.reduce((sum, e) => sum + (e.completed || 0), 0);

  async function handleConfirm() {
    if (!confirm) return;

    const target = confirm;
    setConfirm(null);

    try {
      if (target.kind === "one") {
        await dbDelete("history", target.id);
        setEntries((prev) => prev.filter((e) => e.id !== target.id));
      } else {
        await dbDeleteByIndex("history", "userKey", userKey);
        setEntries([]);
      }

      pushToast("success", target.kind === "one" ? "History entry removed." : "History cleared.");
    } catch {
      pushToast("error", "Unable to update your history.");
    }
  }

  if (loading) return <Spinner />;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold">History</h1>

          <p className="text-gray-400 mt-2 text-sm sm:text-base">
            Every generation run, with the settings you used.
          </p>
        </div>

        {entries.length > 0 && (
          <button
            onClick={() => setConfirm({ kind: "all" })}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400 text-xs font-semibold"
          >
            <Trash2 size={15} />
            Clear history
          </button>
        )}
      </div>

      {entries.length === 0 ? (
        <EmptyState
          icon={Clock}
          title="Nothing here yet"
          text="Each time you generate images, the run is logged here so you can repeat it later."
          actionLabel="Generate images"
          onAction={onGoStudio}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
            {[
              ["Runs", entries.length],
              ["Images created", totalGenerated],
              ["Projects", projectCount],
              ["Last run", relativeTime(entries[0]?.createdAt)],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-2xl bg-[#111624] border border-white/10 p-4"
              >
                <p className="text-xs text-gray-500">{label}</p>
                <p className="text-2xl font-bold mt-1">{value}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-col lg:flex-row gap-3 mb-6">
            <div className="relative flex-1">
              <Search
                size={16}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500"
              />

              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setVisible(20);
                }}
                placeholder="Search by project name"
                className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#111624] border border-white/10 outline-none focus:border-purple-500 text-sm"
              />
            </div>

            <div className="flex gap-2 overflow-x-auto">
              {["all", "completed", "stopped", "failed"].map((f) => (
                <button
                  key={f}
                  onClick={() => {
                    setFilter(f);
                    setVisible(20);
                  }}
                  className={`px-4 py-3 rounded-xl border text-sm font-semibold capitalize whitespace-nowrap transition ${filter === f
                    ? "bg-purple-600 border-purple-500"
                    : "bg-[#111624] border-white/10 text-gray-400 hover:border-white/25"
                    }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="text-center text-sm text-gray-500 py-12">
              No runs match your filters.
            </p>
          ) : (
            <div className="space-y-7">
              {groups.map((group) => (
                <section key={group.label}>
                  <h2 className="text-xs text-gray-400 mb-3">{group.label}</h2>

                  <div className="space-y-3">
                    {group.items.map((e) => {
                      const style = STATUS_STYLES[e.status] || STATUS_STYLES.completed;
                      const projectExists = e.projectId && projectIds.has(e.projectId);

                      return (
                        <div
                          key={e.id}
                          className="rounded-2xl border border-white/10 bg-[#111624] p-4 flex flex-col lg:flex-row lg:items-center gap-4"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-semibold truncate max-w-full">
                                {e.projectName || "Untitled product"}
                              </p>

                              <span
                                className={`text-[11px] font-semibold border rounded-full px-2.5 py-0.5 ${style.badge}`}
                              >
                                {style.label}
                              </span>
                            </div>

                            <p className="text-xs text-gray-400 mt-1.5">
                              {formatTime(e.createdAt)} · {e.completed}/{e.requested} images
                              {e.durationSec ? ` · ${formatDuration(e.durationSec)}` : ""}
                            </p>

                            <p className="text-xs text-gray-500 mt-1">
                              {e.width} × {e.height} px · {e.format}
                              {e.format !== "PNG" ? ` ${e.quality}%` : ""} · Shadow {e.shadow}%
                            </p>

                            {e.status === "failed" && e.error && (
                              <p className="text-xs text-red-400 mt-1.5">{e.error}</p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {projectExists && (
                              <button
                                onClick={() => onOpenProject(e.projectId)}
                                className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold"
                              >
                                <FolderOpen size={14} />
                                View project
                              </button>
                            )}

                            <button
                              onClick={() => onRerun(e)}
                              className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-xs font-semibold"
                            >
                              <RotateCcw size={14} />
                              Run again
                            </button>

                            <button
                              onClick={() => setConfirm({ kind: "one", id: e.id })}
                              aria-label="Remove from history"
                              className="p-2 rounded-lg text-gray-500 hover:text-red-400 hover:bg-red-500/10"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}

          {filtered.length > visible && (
            <button
              onClick={() => setVisible((v) => v + 20)}
              className="w-full mt-6 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm font-semibold"
            >
              Show more ({filtered.length - visible} left)
            </button>
          )}
        </>
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.kind === "all" ? "Clear all history?" : "Remove this entry?"}
          message={
            confirm.kind === "all"
              ? "All logged runs will be removed. Your projects and images are not affected."
              : "This run will be removed from your history. Your images are not affected."
          }
          confirmLabel={confirm.kind === "all" ? "Clear history" : "Remove"}
          onConfirm={handleConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

// =====================================================
// MAIN PAGE
// =====================================================
export default function HomePage() {
  const router = useRouter();

  // NAVIGATION
  const [view, setView] = useState("dashboard");
  const [openProjectId, setOpenProjectId] = useState(null);
  const [activeProjectId, setActiveProjectId] = useState(null);

  // AUTHENTICATION
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authError, setAuthError] = useState("");

  // IMAGE SETTINGS
  const [image, setImage] = useState(null);
  const [file, setFile] = useState(null);
  const [imageInfo, setImageInfo] = useState(null);
  const [isDragging, setIsDragging] = useState(false);

  const [count, setCount] = useState("1");
  const [customCount, setCustomCount] = useState(false);

  const [width, setWidth] = useState(1254);
  const [height, setHeight] = useState(1254);
  const [ratioLock, setRatioLock] = useState(true);
  const [ratio, setRatio] = useState(1);

  const [format, setFormat] = useState("JPG");
  const [quality, setQuality] = useState(90);
  const [shadow, setShadow] = useState(5);
  const [shadowLoaded, setShadowLoaded] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  const [sizePreset, setSizePreset] = useState("1254");
  const [originalRecord, setOriginalRecord] = useState(null);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorError, setEditorError] = useState("");

  // AI GENERATION
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState({
    completed: 0,
    total: 0,
  });
  const [generationError, setGenerationError] = useState("");
  const [generatedImages, setGeneratedImages] = useState([]);
  const [startedAt, setStartedAt] = useState(null);
  const [now, setNow] = useState(Date.now());

  // UI EXTRAS
  const [toasts, setToasts] = useState([]);
  const [lightbox, setLightbox] = useState(null);

  const abortRef = useRef(null);
  const imageRef = useRef(null);
  const generatedRef = useRef([]);
  imageRef.current = image;
  generatedRef.current = generatedImages;

  const userKey = String(user?.email || user?.id || "guest");

  // ---------- toasts ----------
  function pushToast(type, message) {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }

  // ---------- navigation ----------
  function go(next) {
    setView(next);
    setLightbox(null);

    if (next === "projects") setOpenProjectId(null);

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openProjectFromAnywhere(projectId) {
    setOpenProjectId(projectId);
    setView("projects");
    setLightbox(null);
    window.scrollTo({ top: 0 });
  }

  // Load previously selected shadow setting.
  useEffect(() => {
    const savedShadow = localStorage.getItem("pixora_shadow");

    if (savedShadow !== null) {
      const value = Number(savedShadow);

      if (Number.isFinite(value)) {
        setShadow(Math.min(30, Math.max(0, value)));
      }
    }

    setShadowLoaded(true);
  }, []);

  // Save shadow setting whenever it changes.
  useEffect(() => {
    if (!shadowLoaded) return;

    localStorage.setItem("pixora_shadow", String(shadow));
  }, [shadow, shadowLoaded]);

  // Load remembered output settings.
  useEffect(() => {
    try {
      const raw = localStorage.getItem("pixora_settings");

      if (raw) {
        const s = JSON.parse(raw);

        if (["JPG", "PNG", "WEBP"].includes(s.format)) setFormat(s.format);

        if (Number.isFinite(s.quality)) {
          setQuality(Math.min(100, Math.max(50, s.quality)));
        }

        const c = Number(s.count);
        if (Number.isInteger(c) && c >= 1 && c <= 100) {
          setCount(String(c));
          setCustomCount(!COUNT_PRESETS.includes(c));
        }

        const w = Number(s.width);
        const h = Number(s.height);
        if (w >= 100 && h >= 100 && w <= 10000 && h <= 10000) {
          setWidth(w);
          setHeight(h);
          setRatio(w / h);
          setSizePreset(w === h && PRESET_SIZES.includes(String(w)) ? String(w) : "custom");
        }
      }
    } catch {
      // ignore broken saved settings
    }

    setSettingsLoaded(true);
  }, []);

  // Save output settings whenever they change.
  useEffect(() => {
    if (!settingsLoaded) return;

    try {
      localStorage.setItem(
        "pixora_settings",
        JSON.stringify({
          format,
          quality,
          count: Number(count) || 1,
          width: Number(width) || 1254,
          height: Number(height) || 1254,
        })
      );
    } catch {
      // storage may be unavailable
    }
  }, [format, quality, count, width, height, settingsLoaded]);

  // VERIFY LOGIN SESSION
  useEffect(() => {
    let active = true;

    async function verifySession() {
      const token = localStorage.getItem("pixora_token");

      if (!token) {
        router.replace("/login");
        return;
      }

      try {
        const response = await fetch(`${API}/api/auth/me`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        if (response.status === 401 || response.status === 403) {
          localStorage.removeItem("pixora_token");
          localStorage.removeItem("pixora_user");

          router.replace("/login");
          return;
        }

        if (!response.ok) {
          throw new Error("Unable to verify your account.");
        }

        const data = await response.json();

        if (active) {
          setUser(data.user);
          localStorage.setItem("pixora_user", JSON.stringify(data.user));
        }
      } catch (error) {
        if (active) {
          setAuthError(
            "Unable to connect to the server. Please check that the backend is running."
          );
        }
      } finally {
        if (active) {
          setCheckingAuth(false);
        }
      }
    }

    verifySession();

    return () => {
      active = false;
    };
  }, [router]);

  // Tick clock while generating (for elapsed time / ETA).
  useEffect(() => {
    if (!isGenerating) return;

    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isGenerating]);

  // Cleanup object URLs + running requests when leaving the page.
  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (imageRef.current) URL.revokeObjectURL(imageRef.current);
      generatedRef.current.forEach((item) => URL.revokeObjectURL(item.url));
    };
  }, []);

  // LOGOUT
  function handleLogout() {
    localStorage.removeItem("pixora_token");
    localStorage.removeItem("pixora_user");

    router.replace("/login");
  }

  // RETRY AUTHENTICATION
  function retryAuthentication() {
    window.location.reload();
  }

  // IMAGE UPLOAD
  function processFile(selected) {
    if (!selected) return;

    if (!selected.type.startsWith("image/")) {
      pushToast("error", "Please select a valid image (JPG, PNG or WEBP).");
      return;
    }

    if (image) URL.revokeObjectURL(image);

    const url = URL.createObjectURL(selected);

    setFile(selected);
    setImage(url);
    setImageInfo({ width: 0, height: 0, size: selected.size });

    // A fresh upload is a new project.
    setActiveProjectId(null);

    setOriginalRecord(null);
    setEditorError("");

    const probe = new window.Image();
    probe.onload = () => {
      setImageInfo({
        width: probe.naturalWidth,
        height: probe.naturalHeight,
        size: selected.size,
      });
    };
    probe.src = url;
  }

  function handleUpload(e) {
    const selected = e.target.files?.[0];

    processFile(selected);

    // allow selecting the same file again
    e.target.value = "";
  }

  function handleDrop(e) {
    e.preventDefault();
    setIsDragging(false);

    processFile(e.dataTransfer?.files?.[0]);
  }

  function removeImage() {
    if (image) URL.revokeObjectURL(image);

    setImage(null);
    setFile(null);
    setImageInfo(null);
    setActiveProjectId(null);
    setOriginalRecord(null);
    setEditorError("");
  }

  async function handleOpenEditor() {
    if (!file) {
      setEditorError("Please upload a product image first.");
      return;
    }

    setEditorLoading(true);
    setEditorError("");

    try {
      const token = localStorage.getItem("pixora_token");

      if (!token) {
        router.replace("/login");
        return;
      }

      let original = originalRecord;

      // STEP 1: Upload original image only once.
      if (!original) {
        const formData = new FormData();

        formData.append("file", file);

        const uploadResponse = await fetch(`${API}/api/images/upload-original`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
        });

        const uploadData = await uploadResponse.json();

        if (!uploadResponse.ok) {
          throw new Error(uploadData.detail || "Original image upload failed.");
        }

        original = uploadData;
        setOriginalRecord(original);
      }

      // STEP 2: Generate AI mask using U2Net.
      const maskResponse = await fetch(`${API}/api/masks/auto`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          image_id: original.image_id,
          width: original.width,
          height: original.height,
        }),
      });

      const maskData = await maskResponse.json();

      if (!maskResponse.ok) {
        throw new Error(maskData.detail || "AI mask generation failed.");
      }

      // STEP 3: Open editor with AI-generated mask.
      const params = new URLSearchParams({
        imageId: original.image_id,
        maskId: maskData.mask_id,

        // Actual original image dimensions for accurate brush coordinates
        width: String(original.width),
        height: String(original.height),

        // Separate export dimensions
        exportWidth: String(width),
        exportHeight: String(height),

        format,
        quality: String(quality),
        shadow: String(shadow),
        count: String(count),
      });

      router.push(`/editor?${params.toString()}`);
    } catch (error) {
      setEditorError(error.message || "Unable to generate AI mask.");
    } finally {
      setEditorLoading(false);
    }
  }

  async function handleGenerate() {
    if (!file) {
      setGenerationError("Please upload a product image first.");
      return;
    }

    const total = Number(count);

    if (!Number.isInteger(total) || total < 1 || total > 100) {
      setGenerationError("Please select between 1 and 100 images.");
      return;
    }

    const token = localStorage.getItem("pixora_token");

    if (!token) {
      router.replace("/login");
      return;
    }

    // Release previous preview URLs.
    generatedImages.forEach((item) => {
      URL.revokeObjectURL(item.url);
    });

    const controller = new AbortController();
    abortRef.current = controller;

    setGeneratedImages([]);
    setGenerationError("");
    setIsGenerating(true);
    setStartedAt(Date.now());
    setNow(Date.now());
    setGenerationProgress({
      completed: 0,
      total,
    });

    let finished = 0;

    // ----- library (projects + history) bookkeeping -----
    const runId = uid();
    const runStartedAt = Date.now();
    const projectName =
      (file.name || "Product").replace(/\.[^.]+$/, "").slice(0, 60) || "Product";
    const runSettings = {
      width: Number(width),
      height: Number(height),
      format,
      quality: Number(quality),
      shadow: Number(shadow),
      count: total,
    };

    let persist = true;
    let projectId = activeProjectId;
    let createdProjectNow = false;
    let savedCount = 0;
    let loggedProjectName = projectName;
    let status = "completed";
    let errorMessage = "";

    try {
      const existing = projectId ? await dbGet("projects", projectId) : null;

      if (existing && existing.userKey === userKey) {
        loggedProjectName = existing.name;
      } else {
        const thumb = await makeThumb(file);

        projectId = uid();

        await dbPut("originals", {
          projectId,
          blob: file,
          name: file.name,
        });

        await dbPut("projects", {
          id: projectId,
          userKey,
          name: projectName,
          originalName: file.name,
          thumb,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          imageCount: 0,
          settings: runSettings,
        });

        createdProjectNow = true;
        setActiveProjectId(projectId);
      }
    } catch {
      persist = false;
      projectId = null;

      pushToast(
        "info",
        "Couldn't save to My Projects (browser storage unavailable). You can still download your images."
      );
    }

    try {
      let original = originalRecord;

      // STEP 1: Upload original only once.
      if (!original) {
        const formData = new FormData();
        formData.append("file", file);

        const uploadResponse = await fetch(`${API}/api/images/upload-original`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
          signal: controller.signal,
        });

        const uploadData = await uploadResponse.json().catch(() => ({}));

        if (!uploadResponse.ok) {
          throw new Error(uploadData.detail || "Original image upload failed.");
        }

        original = uploadData;
        setOriginalRecord(original);
      }

      // STEP 2: Generate product mask once.
      const maskResponse = await fetch(`${API}/api/masks/auto`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          image_id: original.image_id,
          width: original.width,
          height: original.height,
        }),
        signal: controller.signal,
      });

      const maskData = await maskResponse.json().catch(() => ({}));

      if (!maskResponse.ok) {
        throw new Error(maskData.detail || "AI mask generation failed.");
      }

      // STEP 3: Generate images one by one.
      for (let i = 0; i < total; i++) {
        const response = await fetch(`${API}/api/backgrounds/composite`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            image_id: original.image_id,
            mask_id: maskData.mask_id,
            width: Number(width),
            height: Number(height),
            format,
            quality: Number(quality),
            shadow: Number(shadow),
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));

          throw new Error(
            `Image ${i + 1}: ${errorData.detail || "Generation failed."}`
          );
        }

        const blob = await response.blob();
        const imageUrl = URL.createObjectURL(blob);
        const filename = `pixora-image-${String(i + 1).padStart(3, "0")}.${format.toLowerCase()}`;
        const seed = response.headers.get("X-Background-Seed");

        setGeneratedImages((previous) => [
          ...previous,
          {
            id: i + 1,
            url: imageUrl,
            filename,
            seed,
          },
        ]);

        // Save a copy in the local library (never blocks generation).
        if (persist && projectId) {
          try {
            await dbPut("images", {
              id: `${runId}-${i + 1}`,
              projectId,
              runId,
              blob,
              filename,
              seed,
              index: i + 1,
              createdAt: runStartedAt,
              width: Number(width),
              height: Number(height),
              format,
            });

            savedCount += 1;
          } catch {
            persist = false;

            pushToast(
              "info",
              "Browser storage is full, so new images are no longer saved to My Projects."
            );
          }
        }

        finished = i + 1;

        setGenerationProgress({
          completed: i + 1,
          total,
        });
      }

      pushToast(
        "success",
        `${total} ${total === 1 ? "image is" : "images are"} ready to download.`
      );
    } catch (error) {
      if (error?.name === "AbortError") {
        status = "stopped";

        pushToast(
          "info",
          finished > 0
            ? `Stopped. ${finished} ${finished === 1 ? "image was" : "images were"} saved.`
            : "Generation stopped."
        );
      } else {
        status = "failed";
        errorMessage = error?.message || "AI image generation failed.";

        setGenerationError(errorMessage);
      }
    } finally {
      abortRef.current = null;

      // Update the library: project totals + a history entry for this run.
      if (projectId || persist) {
        try {
          let historyProjectId = projectId;

          if (projectId) {
            if (finished === 0 && savedCount === 0 && createdProjectNow) {
              // Nothing was produced: don't leave an empty project behind.
              await deleteProjectEverywhere(projectId);
              setActiveProjectId(null);
              historyProjectId = null;
            } else {
              const project = await dbGet("projects", projectId);

              if (project) {
                await dbPut("projects", {
                  ...project,
                  imageCount: (project.imageCount || 0) + savedCount,
                  updatedAt: Date.now(),
                  settings: runSettings,
                });
              }
            }
          }

          await dbPut("history", {
            id: runId,
            userKey,
            projectId: historyProjectId,
            projectName: loggedProjectName,
            createdAt: runStartedAt,
            finishedAt: Date.now(),
            durationSec: Math.round((Date.now() - runStartedAt) / 1000),
            requested: total,
            completed: finished,
            status,
            error: errorMessage,
            width: runSettings.width,
            height: runSettings.height,
            format,
            quality: runSettings.quality,
            shadow: runSettings.shadow,
          });
        } catch {
          // history is a convenience, never break the generation flow
        }
      }

      setIsGenerating(false);
    }
  }

  function handleStop() {
    if (abortRef.current) abortRef.current.abort();
  }

  // DOWNLOAD ALL GENERATED IMAGES
  async function handleDownloadAll() {
    if (generatedImages.length === 0) return;

    for (const item of generatedImages) {
      triggerDownload(item.url, item.filename);

      // Small delay between downloads.
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  function clearResults() {
    generatedImages.forEach((item) => URL.revokeObjectURL(item.url));
    setGeneratedImages([]);
    setLightbox(null);
    setGenerationError("");
  }

  function removeGenerated(id) {
    setGeneratedImages((previous) => {
      const target = previous.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return previous.filter((p) => p.id !== id);
    });
    setLightbox(null);
  }

  // SIZE PRESETS
  function changePreset(value) {
    setSizePreset(value);

    if (value !== "custom") {
      const size = Number(value);

      setWidth(size);
      setHeight(size);
      setRatio(1);
    }
  }

  function changeWidth(value) {
    const w = Number(value);

    setWidth(value === "" ? "" : w);

    if (ratioLock && w > 0) {
      setHeight(Math.round(w / ratio));
    }

    setSizePreset("custom");
  }

  function changeHeight(value) {
    const h = Number(value);

    setHeight(value === "" ? "" : h);

    if (ratioLock && h > 0) {
      setWidth(Math.round(h * ratio));
    }

    setSizePreset("custom");
  }

  function toggleRatioLock() {
    if (!ratioLock && Number(width) > 0 && Number(height) > 0) {
      setRatio(Number(width) / Number(height));
    }

    setRatioLock(!ratioLock);
  }

  function applySettings(s) {
    if (!s) return;

    const w = Number(s.width);
    const h = Number(s.height);

    if (w >= 100 && h >= 100 && w <= 10000 && h <= 10000) {
      setWidth(w);
      setHeight(h);
      setRatio(w / h);
      setSizePreset(w === h && PRESET_SIZES.includes(String(w)) ? String(w) : "custom");
    }

    if (["JPG", "PNG", "WEBP"].includes(s.format)) setFormat(s.format);

    if (Number.isFinite(Number(s.quality))) {
      setQuality(Math.min(100, Math.max(50, Number(s.quality))));
    }

    if (Number.isFinite(Number(s.shadow))) {
      setShadow(Math.min(30, Math.max(0, Number(s.shadow))));
    }

    const c = Number(s.count ?? s.requested);

    if (Number.isInteger(c) && c >= 1 && c <= 100) {
      setCount(String(c));
      setCustomCount(!COUNT_PRESETS.includes(c));
    }
  }

  function resetSettings() {
    setCount("1");
    setCustomCount(false);
    setWidth(1254);
    setHeight(1254);
    setRatio(1);
    setRatioLock(true);
    setSizePreset("1254");
    setFormat("JPG");
    setQuality(90);
    setShadow(5);
    pushToast("info", "Settings reset to defaults.");
  }

  // ---------- reuse a saved project / history run ----------
  async function loadProjectIntoStudio(project, settings) {
    if (isGenerating) {
      pushToast("info", "Wait for the current generation to finish first.");
      return false;
    }

    try {
      const record = await dbGet("originals", project.id);

      if (!record?.blob) {
        pushToast("error", "The original photo for this project is no longer saved.");
        return false;
      }

      const restored = new File(
        [record.blob],
        record.name || `${project.name}.jpg`,
        { type: record.blob.type || "image/jpeg" }
      );

      clearResults();
      processFile(restored);
      setActiveProjectId(project.id);
      applySettings(settings || project.settings);

      setView("dashboard");
      window.scrollTo({ top: 0 });

      pushToast("success", `"${project.name}" is ready. Adjust the settings and generate more.`);

      return true;
    } catch {
      pushToast("error", "Unable to open this project.");
      return false;
    }
  }

  async function rerunFromHistory(entry) {
    if (isGenerating) {
      pushToast("info", "Wait for the current generation to finish first.");
      return;
    }

    try {
      const project = entry.projectId ? await dbGet("projects", entry.projectId) : null;

      if (project) {
        await loadProjectIntoStudio(project, entry);
        return;
      }
    } catch {
      // fall through to settings-only
    }

    applySettings(entry);
    setView("dashboard");
    window.scrollTo({ top: 0 });

    pushToast(
      "info",
      "Settings restored. The original product is no longer saved, so upload it again."
    );
  }

  // VALIDATION
  const totalImages = Number(count);

  const validSettings = Boolean(
    image &&
    Number.isInteger(totalImages) &&
    totalImages >= 1 &&
    totalImages <= 100 &&
    Number.isInteger(Number(width)) &&
    Number.isInteger(Number(height)) &&
    Number(width) >= 100 &&
    Number(height) >= 100 &&
    Number(width) <= 10000 &&
    Number(height) <= 10000
  );

  // PROGRESS / ETA
  const percent = generationProgress.total
    ? (generationProgress.completed / generationProgress.total) * 100
    : 0;
  const elapsedSeconds = startedAt ? (now - startedAt) / 1000 : 0;
  const etaSeconds =
    generationProgress.completed > 0
      ? (elapsedSeconds / generationProgress.completed) *
      (generationProgress.total - generationProgress.completed)
      : null;

  // STEPS
  const steps = [
    { label: "Upload", done: Boolean(image) },
    { label: "Configure", done: validSettings },
    { label: "Generate", done: generatedImages.length > 0 && !isGenerating },
  ];

  // AUTHENTICATION LOADING SCREEN
  if (checkingAuth) {
    return (
      <main className="min-h-screen bg-[#080B14] flex flex-col items-center justify-center text-white">
        <div className="h-12 w-12 rounded-xl bg-purple-600 flex items-center justify-center mb-5">
          <Sparkles size={25} />
        </div>

        <div className="h-7 w-7 border-2 border-purple-500 border-t-transparent rounded-full animate-spin mb-4" />

        <p className="text-gray-300 text-sm">Verifying your account...</p>
      </main>
    );
  }

  // BACKEND CONNECTION ERROR
  if (authError) {
    return (
      <main className="min-h-screen bg-[#080B14] flex items-center justify-center px-5 text-white">
        <div className="max-w-md w-full bg-[#111624] border border-white/10 rounded-2xl p-8 text-center">
          <h1 className="text-xl font-bold mb-3">Connection Problem</h1>

          <p className="text-gray-400 text-sm mb-6">{authError}</p>

          <button
            onClick={retryAuthentication}
            className="w-full bg-purple-600 hover:bg-purple-500 rounded-xl py-3 font-semibold"
          >
            Try Again
          </button>

          <button
            onClick={handleLogout}
            className="text-sm text-gray-400 hover:text-white mt-5"
          >
            Back to Login
          </button>
        </div>
      </main>
    );
  }

  const cardClass = "bg-[#111624] border border-white/10 rounded-2xl p-4 sm:p-5";
  const inputClass =
    "w-full mt-2 p-3 rounded-xl bg-[#0B101D] border border-white/10 outline-none focus:border-purple-500 focus-visible:ring-2 focus-visible:ring-purple-500/40";
  const chipOn = "bg-purple-600 border-purple-500 text-white";
  const chipOff = "bg-[#0B101D] border-white/10 text-gray-400 hover:border-white/25";

  const navItems = [
    { id: "dashboard", label: "Dashboard", icon: Home },
    { id: "projects", label: "My Projects", icon: Images },
    { id: "history", label: "History", icon: Clock },
  ];

  const headerTitles = {
    dashboard: ["Product Studio", "Create professional product photos"],
    projects: ["My Projects", "Your saved products and generated images"],
    history: ["History", "Every generation run in one place"],
  };

  return (
    <main className="min-h-screen bg-[#080B14] text-white flex">
      <style>{`
       @keyframes pixora-scan {
  0% {
    transform: translateY(-100%);
  }
  100% {
    transform: translateY(400%);
  }
}

.pixora-scan-line {
  animation: pixora-scan 2.8s ease-in-out infinite;
  will-change: transform;
}
        @keyframes pixora-toast { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
        .pixora-toast { animation: pixora-toast .2s ease-out; }
        @media (prefers-reduced-motion: reduce) {
          .pixora-scan-line, .pixora-toast { animation: none; }
        }
      `}</style>

      {/* TOASTS */}
      <div
        aria-live="polite"
        className="fixed top-3 right-3 left-3 sm:left-auto sm:w-96 z-[90] space-y-2 pointer-events-none"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pixora-toast pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-xl backdrop-blur ${t.type === "success"
              ? "bg-green-500/15 border-green-500/30 text-green-200"
              : t.type === "error"
                ? "bg-red-500/15 border-red-500/30 text-red-200"
                : "bg-purple-500/15 border-purple-500/30 text-purple-100"
              }`}
          >
            {t.type === "success" ? (
              <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
            ) : t.type === "error" ? (
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
            ) : (
              <Info size={18} className="mt-0.5 shrink-0" />
            )}
            <span className="flex-1">{t.message}</span>
          </div>
        ))}
      </div>

      {/* SIDEBAR (desktop) */}
      <aside className="hidden lg:flex w-64 shrink-0 border-r border-white/10 p-6 flex-col sticky top-0 h-screen">
        <div className="flex items-center gap-3 mb-12">
          <div className="h-11 w-11 rounded-xl bg-purple-600 flex items-center justify-center">
            <Sparkles size={24} />
          </div>

          <div>
            <h1 className="text-xl font-bold">Pixora Studio</h1>
            <p className="text-xs text-gray-500">AI Product Photography</p>
          </div>
        </div>

        <p className="text-xs text-gray-500 uppercase mb-4">Workspace</p>

        <nav className="space-y-2">
          {navItems.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => go(id)}
              aria-current={view === id ? "page" : undefined}
              className={`w-full flex items-center gap-3 p-3 rounded-xl text-left transition ${view === id
                ? "bg-purple-600/20 text-purple-300"
                : "text-gray-400 hover:bg-white/5 hover:text-white"
                }`}
            >
              <Icon size={19} /> {label}
            </button>
          ))}
        </nav>

        <div className="mt-auto p-4 rounded-xl bg-white/5 border border-white/10">
          <Crown className="text-purple-400 mb-3" />

          <p className="font-semibold text-sm">Your Own Studio</p>

          <p className="text-xs text-gray-500 mt-2">
            Your personal product photo editor.
          </p>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <section
        className={`flex-1 min-w-0 lg:pb-0 ${view === "dashboard" ? "pb-40" : "pb-24"
          }`}
      >
        {/* HEADER */}
        <header className="sticky top-0 z-30 bg-[#080B14]/85 backdrop-blur border-b border-white/10 px-4 sm:px-6 md:px-10 py-3 flex items-center justify-between gap-3">
          {/* mobile logo */}
          <div className="flex items-center gap-3 lg:hidden">
            <div className="h-9 w-9 rounded-xl bg-purple-600 flex items-center justify-center">
              <Sparkles size={19} />
            </div>
            <div>
              <h2 className="font-semibold leading-tight">Pixora Studio</h2>
              <p className="text-[11px] text-gray-500 leading-tight">
                {headerTitles[view][0]}
              </p>
            </div>
          </div>

          {/* desktop title */}
          <div className="hidden lg:block">
            <h2 className="font-semibold text-lg">{headerTitles[view][0]}</h2>

            <p className="text-xs text-gray-500">{headerTitles[view][1]}</p>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* background generation indicator */}
            {isGenerating && view !== "dashboard" && (
              <button
                onClick={() => go("dashboard")}
                className="flex items-center gap-2 bg-purple-500/15 border border-purple-500/30 text-purple-200 px-3 py-2 rounded-full text-xs font-semibold"
              >
                <span className="h-2 w-2 rounded-full bg-purple-400 animate-pulse" />
                {generationProgress.completed}/{generationProgress.total}
                <span className="hidden sm:inline">generating</span>
              </button>
            )}

            <div className="hidden md:flex items-center gap-2 bg-green-500/10 text-green-400 px-3 py-2 rounded-full text-xs">
              ● Local Workspace
            </div>

            {/* USER PROFILE */}
            <div className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-2.5 sm:px-3 py-2">
              <UserRound size={18} className="text-purple-400 shrink-0" />

              <div className="hidden sm:block max-w-[150px]">
                <p className="text-xs font-semibold truncate">{user?.name}</p>

                <p className="text-[10px] text-gray-500 truncate">
                  {user?.email}
                </p>
              </div>
            </div>

            {/* LOGOUT */}
            <button
              onClick={handleLogout}
              aria-label="Logout"
              className="flex items-center gap-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-xl px-3 py-2 text-xs font-semibold transition"
            >
              <LogOut size={16} />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        <div className="max-w-7xl mx-auto p-4 sm:p-6 md:p-10">
          {/* ================= PROJECTS ================= */}
          {view === "projects" && (
            <ProjectsView
              userKey={userKey}
              openProjectId={openProjectId}
              setOpenProjectId={setOpenProjectId}
              onReuse={loadProjectIntoStudio}
              onGoStudio={() => go("dashboard")}
              pushToast={pushToast}
              setLightbox={setLightbox}
            />
          )}

          {/* ================= HISTORY ================= */}
          {view === "history" && (
            <HistoryView
              userKey={userKey}
              onOpenProject={openProjectFromAnywhere}
              onRerun={rerunFromHistory}
              onGoStudio={() => go("dashboard")}
              pushToast={pushToast}
            />
          )}

          {/* ================= DASHBOARD ================= */}
          {view === "dashboard" && (
            <>
              {/* HERO */}
              <div className="mb-7 md:mb-9 flex flex-col md:flex-row md:items-end md:justify-between gap-5">
                <div>
                  <p className="text-purple-400 text-sm mb-2">
                    AI PRODUCT IMAGE GENERATOR
                  </p>

                  <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold">
                    Create stunning product photos.
                  </h1>

                  <p className="text-gray-400 mt-3 text-sm sm:text-base">
                    One product. Multiple professional white background images.
                  </p>
                </div>

                {/* STEPPER */}
                <ol className="flex items-center gap-2 text-xs shrink-0">
                  {steps.map((s, i) => (
                    <li key={s.label} className="flex items-center gap-2">
                      <span
                        className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 ${s.done
                          ? "border-green-500/30 bg-green-500/10 text-green-300"
                          : "border-white/10 bg-white/5 text-gray-400"
                          }`}
                      >
                        {s.done ? (
                          <CheckCircle2 size={13} />
                        ) : (
                          <span className="h-3 w-3 rounded-full border border-current" />
                        )}
                        {s.label}
                      </span>
                      {i < steps.length - 1 && (
                        <span className="h-px w-4 bg-white/15" />
                      )}
                    </li>
                  ))}
                </ol>
              </div>

              <div className="grid xl:grid-cols-[1fr_380px] gap-5 md:gap-6 items-start">
                {/* LEFT COLUMN */}
                <div className="space-y-5 min-w-0">
                  {/* UPLOAD */}
                  <div className={cardClass}>
                    <div className="flex justify-between items-center mb-5">
                      <h3 className="font-semibold flex items-center gap-2">
                        <ImagePlus size={19} className="text-purple-400" />
                        Upload Product
                      </h3>

                      {image && (
                        <button
                          onClick={removeImage}
                          aria-label="Remove image"
                          className="p-1.5 rounded-lg text-gray-400 hover:text-red-400 hover:bg-white/5"
                        >
                          <X size={19} />
                        </button>
                      )}
                    </div>

                    <label
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDragging(true);
                      }}
                      onDragLeave={() => setIsDragging(false)}
                      onDrop={handleDrop}
                      className={`min-h-[240px] sm:min-h-[300px] border-2 border-dashed rounded-xl flex flex-col items-center justify-center cursor-pointer overflow-hidden p-4 sm:p-5 transition ${isDragging
                        ? "border-purple-400 bg-purple-500/10"
                        : "border-white/15 hover:border-purple-500 bg-[#0B101D]"
                        }`}
                    >
                      {image ? (
                        <img
                          src={image}
                          alt="Product preview"
                          className="max-h-[240px] sm:max-h-[270px] max-w-full object-contain"
                        />
                      ) : (
                        <>
                          <Upload size={32} className="text-purple-400 mb-4" />

                          <p className="font-semibold text-center">
                            {isDragging
                              ? "Drop your image here"
                              : "Upload your product image"}
                          </p>

                          <p className="text-sm text-gray-500 mt-2 text-center">
                            Tap to browse or drag and drop
                          </p>

                          <p className="text-xs text-gray-600 mt-4">
                            JPG, PNG, WEBP
                          </p>
                        </>
                      )}

                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={handleUpload}
                      />
                    </label>

                    {file && (
                      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                        <span className="flex items-center gap-2 text-green-400 min-w-0">
                          <CheckCircle2 size={17} className="shrink-0" />
                          <span className="truncate">{file.name}</span>
                        </span>

                        {imageInfo && (
                          <span className="text-xs text-gray-500">
                            {imageInfo.width > 0
                              ? `${imageInfo.width} × ${imageInfo.height} px · `
                              : ""}
                            {formatBytes(imageInfo.size)}
                          </span>
                        )}

                        {activeProjectId && (
                          <span className="text-xs text-purple-300 bg-purple-500/10 border border-purple-500/20 rounded-full px-2.5 py-0.5">
                            Saved project
                          </span>
                        )}
                      </div>
                    )}

                    {file && (
                      <button
                        onClick={handleOpenEditor}
                        disabled={editorLoading || isGenerating}
                        className="w-full mt-5 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 font-semibold transition"
                      >
                        <WandSparkles size={18} />

                        {editorLoading
                          ? "Preparing Image Editor..."
                          : "Open Manual Mask Editor"}
                      </button>
                    )}

                    {editorError && (
                      <p className="text-red-400 text-sm mt-3">{editorError}</p>
                    )}
                  </div>

                  {/* IMAGE SETTINGS */}
                  <div className={cardClass}>
                    <div className="flex items-center justify-between mb-6">
                      <h3 className="font-semibold flex items-center gap-2">
                        <Settings2 size={19} className="text-purple-400" />
                        Image Settings
                      </h3>

                      <button
                        onClick={resetSettings}
                        disabled={isGenerating}
                        className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white disabled:opacity-40"
                      >
                        <RotateCcw size={14} />
                        Reset
                      </button>
                    </div>

                    <label className="text-sm text-gray-300">Number of Images</label>

                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-3">
                      {COUNT_PRESETS.map((n) => (
                        <button
                          key={n}
                          onClick={() => {
                            setCount(String(n));
                            setCustomCount(false);
                          }}
                          className={`py-3 rounded-xl border text-sm font-semibold transition ${!customCount && Number(count) === n ? chipOn : chipOff
                            }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>

                    <button
                      onClick={() => setCustomCount(true)}
                      className={`w-full mt-2 py-3 rounded-xl border text-sm transition ${customCount ? chipOn : chipOff
                        }`}
                    >
                      Custom Image Count
                    </button>

                    {customCount && (
                      <div className="mt-3">
                        <label className="text-xs text-gray-400">
                          Enter number of images (1–100)
                        </label>

                        <input
                          type="number"
                          min="1"
                          max="100"
                          inputMode="numeric"
                          value={count}
                          onChange={(e) => setCount(e.target.value)}
                          className={inputClass}
                          placeholder="Enter image count"
                        />

                        {count !== "" &&
                          (!Number.isInteger(Number(count)) ||
                            Number(count) < 1 ||
                            Number(count) > 100) && (
                            <p className="text-xs text-red-400 mt-2">
                              Enter a whole number from 1 to 100.
                            </p>
                          )}
                      </div>
                    )}

                    <div className="mt-7">
                      <div className="flex justify-between">
                        <label className="text-sm text-gray-300">
                          Shadow Intensity
                        </label>

                        <span className="text-purple-400 text-sm font-semibold">
                          {shadow}%
                        </span>
                      </div>

                      <input
                        type="range"
                        min="0"
                        max="30"
                        step="1"
                        value={shadow}
                        onChange={(e) => setShadow(Number(e.target.value))}
                        className="w-full mt-4 accent-purple-500"
                      />

                      <div className="flex justify-between text-[11px] text-gray-600 mt-1">
                        <span>None</span>
                        <span>Strong</span>
                      </div>

                      <p className="text-xs text-gray-500 mt-2">
                        Subtle natural shadow (1–30%).
                      </p>
                    </div>
                  </div>
                </div>

                {/* RIGHT COLUMN */}
                <div className="space-y-5 min-w-0 xl:sticky xl:top-24">
                  {/* OUTPUT SETTINGS */}
                  <div className={cardClass}>
                    <h3 className="font-semibold mb-6 flex items-center gap-2">
                      <WandSparkles size={19} className="text-purple-400" />
                      Output Settings
                    </h3>

                    <label className="text-sm text-gray-300">Image Size Preset</label>

                    <select
                      value={sizePreset}
                      onChange={(e) => changePreset(e.target.value)}
                      className={inputClass}
                    >
                      <option value="500">500 × 500</option>
                      <option value="800">800 × 800</option>
                      <option value="1000">1000 × 1000</option>
                      <option value="1080">1080 × 1080 (Social)</option>
                      <option value="1254">1254 × 1254 (Marketplace)</option>
                      <option value="2000">2000 × 2000</option>
                      <option value="custom">Custom Size</option>
                    </select>

                    <div className="grid grid-cols-2 gap-3 mt-5">
                      <div>
                        <label className="text-xs text-gray-400">Width (px)</label>

                        <input
                          type="number"
                          min="100"
                          max="10000"
                          inputMode="numeric"
                          value={width}
                          onChange={(e) => changeWidth(e.target.value)}
                          className={inputClass}
                        />
                      </div>

                      <div>
                        <label className="text-xs text-gray-400">Height (px)</label>

                        <input
                          type="number"
                          min="100"
                          max="10000"
                          inputMode="numeric"
                          value={height}
                          onChange={(e) => changeHeight(e.target.value)}
                          className={inputClass}
                        />
                      </div>
                    </div>

                    {(Number(width) < 100 ||
                      Number(height) < 100 ||
                      Number(width) > 10000 ||
                      Number(height) > 10000) && (
                        <p className="text-xs text-red-400 mt-2">
                          Size must be between 100 and 10000 px.
                        </p>
                      )}

                    <button
                      onClick={toggleRatioLock}
                      className="flex items-center gap-2 text-xs text-purple-300 mt-4"
                    >
                      {ratioLock ? <Lock size={15} /> : <Unlock size={15} />}
                      Aspect Ratio Lock: {ratioLock ? "ON" : "OFF"}
                    </button>

                    <div className="border-t border-white/10 my-6" />

                    <label className="text-sm text-gray-300">Image Format</label>

                    <div className="grid grid-cols-3 gap-2 mt-3">
                      {["JPG", "PNG", "WEBP"].map((f) => (
                        <button
                          key={f}
                          onClick={() => setFormat(f)}
                          className={`py-3 rounded-xl border text-sm font-semibold transition ${format === f ? chipOn : chipOff
                            }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>

                    {format !== "PNG" && (
                      <div className="mt-6">
                        <div className="flex justify-between">
                          <label className="text-sm text-gray-300">
                            Image Quality
                          </label>

                          <span className="text-purple-400 text-sm">{quality}%</span>
                        </div>

                        <input
                          type="range"
                          min="50"
                          max="100"
                          step="5"
                          value={quality}
                          onChange={(e) => setQuality(Number(e.target.value))}
                          className="w-full mt-4 accent-purple-500"
                        />

                        <p className="text-xs text-gray-500">
                          Higher quality = larger file size.
                        </p>
                      </div>
                    )}

                    <div className="border-t border-white/10 my-6" />

                    <div className="space-y-4 text-sm">
                      <div className="flex justify-between">
                        <span className="text-gray-400">Background</span>

                        <span className="flex items-center gap-2">
                          <span className="w-4 h-4 rounded border bg-white" />
                          Pure White
                        </span>
                      </div>

                      <div className="flex justify-between">
                        <span className="text-gray-400">Product</span>
                        <span>Original</span>
                      </div>

                      <div className="flex justify-between">
                        <span className="text-gray-400">Shadow</span>
                        <span>{shadow}%</span>
                      </div>
                    </div>
                  </div>

                  {/* GENERATE */}
                  <div className="bg-purple-600/10 border border-purple-500/20 rounded-2xl p-4 sm:p-5">
                    <Sparkles className="text-purple-400 mb-3" size={24} />

                    <h3 className="font-semibold">Ready to Create?</h3>

                    <p className="text-xs text-gray-400 mt-2">
                      {count || 0} images · {width || 0} × {height || 0} px · {format}
                    </p>

                    {!image && (
                      <p className="text-xs text-amber-300/90 mt-3">
                        Upload a product image to get started.
                      </p>
                    )}

                    <div className="flex gap-2 mt-5">
                      <button
                        disabled={!validSettings || isGenerating || editorLoading}
                        onClick={handleGenerate}
                        className="flex-1 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 font-semibold"
                      >
                        <Sparkles size={18} />
                        {isGenerating
                          ? `Generating ${generationProgress.completed}/${generationProgress.total}...`
                          : `Generate ${count || 0} Images`}
                      </button>

                      {isGenerating && (
                        <button
                          onClick={handleStop}
                          aria-label="Stop generation"
                          className="px-4 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 flex items-center gap-2 text-sm font-semibold"
                        >
                          <Square size={14} fill="currentColor" />
                          <span className="hidden sm:inline">Stop</span>
                        </button>
                      )}
                    </div>

                    {isGenerating && (
                      <div className="mt-4">
                        <div className="flex justify-between text-xs text-gray-400 mb-2">
                          <span>AI Background Generation</span>
                          <span>
                            {generationProgress.completed}/{generationProgress.total}
                          </span>
                        </div>

                        <div className="w-full h-2 rounded-full bg-gray-700 overflow-hidden">
                          <div
                            className="h-full bg-purple-500 transition-all duration-300"
                            style={{ width: `${percent}%` }}
                          />
                        </div>

                        <div className="flex justify-between text-[11px] text-gray-500 mt-2">
                          <span>Elapsed {formatDuration(elapsedSeconds)}</span>
                          <span>
                            {etaSeconds !== null
                              ? `About ${formatDuration(etaSeconds)} left`
                              : "Estimating time..."}
                          </span>
                        </div>
                      </div>
                    )}

                    {generationError && (
                      <p className="text-red-400 text-xs mt-3">{generationError}</p>
                    )}

                    <p className="text-xs text-gray-500 mt-3">
                      Each image gets a separately generated AI background. Results are saved to My Projects.
                    </p>
                  </div>
                </div>
              </div>

              {/* OUTPUT PREVIEW (full width) */}
              <div className={`${cardClass} mt-6`}>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 text-gray-400 text-xs">
                    <Download size={16} />
                    OUTPUT PREVIEW
                    <span className="text-purple-400 ml-1">
                      {generatedImages.length} Images
                    </span>
                  </div>

                  <div className="ml-auto flex items-center gap-2">
                    {activeProjectId && generatedImages.length > 0 && !isGenerating && (
                      <button
                        onClick={() => openProjectFromAnywhere(activeProjectId)}
                        className="flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold transition"
                      >
                        <FolderOpen size={14} />
                        <span className="hidden sm:inline">Open in My Projects</span>
                        <span className="sm:hidden">Project</span>
                      </button>
                    )}

                    <button
                      onClick={clearResults}
                      disabled={generatedImages.length === 0 || isGenerating}
                      className="flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold transition"
                    >
                      <Trash2 size={14} />
                      <span className="hidden sm:inline">Clear</span>
                    </button>

                    <button
                      onClick={handleDownloadAll}
                      disabled={generatedImages.length === 0 || isGenerating}
                      className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold transition"
                    >
                      <Download size={15} />
                      Download All
                    </button>
                  </div>
                </div>

                {generatedImages.length === 0 && !isGenerating ? (
                  <div className="text-center py-10">
                    <Images size={36} className="mx-auto text-gray-600" />

                    <p className="text-sm text-gray-400 mt-3">
                      Generated images will appear here.
                    </p>

                    <p className="text-xs text-gray-600 mt-1">
                      Upload a product, pick your settings and press Generate.
                    </p>
                  </div>
                ) : (
                  <div className="mt-5">
                    {/* MAIN LARGE PREVIEW */}
                    <div className="relative w-full max-w-[560px] mx-auto aspect-square rounded-2xl overflow-hidden border border-white/10 bg-[#080B14]">
                      {(isGenerating || generatedImages.length > 0) && (
                        <img
                          src={
                            generatedImages.length > 0
                              ? generatedImages[generatedImages.length - 1].url
                              : image
                          }
                          alt="Product generation preview"
                          className={`absolute inset-0 w-full h-full object-contain bg-white ${isGenerating ? "blur-md scale-105 opacity-75" : ""
                            }`}
                        />
                      )}

                      {isGenerating && (
                        <>

                          {/* MOVING SCAN LINE */}
                          <div className="pixora-scan-line absolute left-0 right-0 h-1/3 pointer-events-none">
                            <div className="relative h-full w-full bg-gradient-to-b from-transparent via-purple-400/20 to-transparent">
                              <div className="absolute top-1/2 left-0 right-0 h-[2px] -translate-y-1/2 bg-purple-300 shadow-[0_0_18px_5px_rgba(168,85,247,0.8)]" />
                              <div className="absolute top-1/2 left-0 right-0 h-12 -translate-y-1/2 bg-purple-400/10 blur-xl" />
                            </div>
                          </div>

                          {/* PREVIEW DARK OVERLAY */}
<div className="absolute inset-0 bg-black/10 pointer-events-none" />

                          {/* GENERATION STATUS */}
                          <div className="absolute bottom-5 left-0 right-0 text-center">
                           <p className="text-sm font-semibold text-white drop-shadow-lg">
  Creating your image
  <span className="inline-flex ml-1">
    <span className="animate-pulse">.</span>
    <span className="animate-pulse [animation-delay:200ms]">.</span>
    <span className="animate-pulse [animation-delay:400ms]">.</span>
  </span>
</p>

<p className="text-xs text-gray-300 mt-1">
  AI is generating a unique studio background
</p>
                          </div>
                        </>
                      )}

                      {!isGenerating && generatedImages.length > 0 && (
                        <>
                          <div className="absolute bottom-3 right-3 rounded-lg bg-black/70 px-3 py-1.5 text-xs text-white">
                            Latest Preview
                          </div>

                          <button
                            onClick={() =>
                              setLightbox({
                                items: generatedImages,
                                index: generatedImages.length - 1,
                              })
                            }
                            aria-label="View full size"
                            className="absolute top-3 right-3 rounded-lg bg-black/70 hover:bg-black/90 p-2 text-white"
                          >
                            <Maximize2 size={16} />
                          </button>
                        </>
                      )}
                    </div>

                    {/* GENERATION PROGRESS */}
                    {isGenerating && (
                      <p className="text-center text-xs text-purple-300 mt-3">
                        Generating image {generationProgress.completed + 1} of{" "}
                        {generationProgress.total}
                      </p>
                    )}

                    {/* ALL GENERATED IMAGES */}
                    {generatedImages.length > 0 && (
                      <div className="mt-7">
                        <p className="text-xs text-gray-400 mb-3">
                          GENERATED IMAGES ({generatedImages.length})
                        </p>

                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3 sm:gap-4">
                          {generatedImages.map((item, index) => (
                            <div
                              key={item.id}
                              className="group rounded-xl overflow-hidden border border-white/10 bg-[#080B14]"
                            >
                              <div className="relative">
                                <button
                                  onClick={() =>
                                    setLightbox({ items: generatedImages, index })
                                  }
                                  className="block w-full"
                                  aria-label={`Open ${item.filename}`}
                                >
                                  <img
                                    src={item.url}
                                    alt={`Generated product ${item.id}`}
                                    className="w-full aspect-square object-contain bg-white"
                                  />
                                </button>

                                <button
                                  onClick={() => removeGenerated(item.id)}
                                  disabled={isGenerating}
                                  aria-label={`Remove ${item.filename}`}
                                  className="absolute top-2 right-2 rounded-lg bg-black/70 hover:bg-red-600 p-1.5 text-white opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100 transition disabled:hidden"
                                >
                                  <X size={14} />
                                </button>

                                {item.seed && (
                                  <span className="absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] text-gray-200">
                                    Seed {item.seed}
                                  </span>
                                )}
                              </div>

                              <div className="p-2">
                                <p className="text-xs text-gray-300 truncate">
                                  {item.filename}
                                </p>

                                <a
                                  href={item.url}
                                  download={item.filename}
                                  className="block text-center text-xs font-semibold bg-purple-600 hover:bg-purple-500 rounded-lg py-2 mt-2"
                                >
                                  Download
                                </a>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          <p className="text-center text-xs text-gray-600 mt-10">
            Pixora Studio · Personal AI Product Photography Workspace
          </p>
        </div>
      </section>

      {/* MOBILE BOTTOM AREA: generate bar (dashboard only) + tab bar */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-40">
        {view === "dashboard" && (
          <div className="border-t border-white/10 bg-[#0B101D]/95 backdrop-blur px-4 pt-3 pb-3">
            {isGenerating && (
              <div className="w-full h-1.5 rounded-full bg-gray-700 overflow-hidden mb-3">
                <div
                  className="h-full bg-purple-500 transition-all duration-300"
                  style={{ width: `${percent}%` }}
                />
              </div>
            )}

            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold truncate">
                  {isGenerating
                    ? `Generating ${generationProgress.completed}/${generationProgress.total}`
                    : `${count || 0} images · ${format}`}
                </p>
                <p className="text-[11px] text-gray-500 truncate">
                  {isGenerating
                    ? etaSeconds !== null
                      ? `About ${formatDuration(etaSeconds)} left`
                      : "Estimating time..."
                    : `${width || 0} × ${height || 0} px`}
                </p>
              </div>

              {isGenerating ? (
                <button
                  onClick={handleStop}
                  className="px-5 py-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 text-sm font-semibold flex items-center gap-2"
                >
                  <Square size={14} fill="currentColor" />
                  Stop
                </button>
              ) : (
                <button
                  disabled={!validSettings || editorLoading}
                  onClick={handleGenerate}
                  className="px-5 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-semibold flex items-center gap-2"
                >
                  <Sparkles size={16} />
                  Generate
                </button>
              )}
            </div>
          </div>
        )}

        <nav className="grid grid-cols-3 border-t border-white/10 bg-[#080B14]/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
          {navItems.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => go(id)}
              aria-current={view === id ? "page" : undefined}
              className={`flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition ${view === id ? "text-purple-300" : "text-gray-500"
                }`}
            >
              <Icon size={20} />
              {label}
            </button>
          ))}
        </nav>
      </div>

      {/* LIGHTBOX */}
      <Lightbox lightbox={lightbox} setLightbox={setLightbox} />
    </main>
  );
}