"use client";

import { RawImage } from "@/components/ui/raw-image";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { Box } from "lucide-react";
import { cn } from "@/components/ui/utils";

// three.js (and deepslate, via the model service) load only when the first thumbnail is queued.
const ThumbnailRendererHost = dynamic(() => import("./item-thumbnail-renderer"), {
  ssr: false,
});

interface ThumbnailInput {
  textureHash: string;
  textureHashes?: string[];
  modelHash?: string | null;
}

export interface ThumbnailJob extends ThumbnailInput {
  key: string;
}

interface ThumbnailCache {
  ensure: (input: ThumbnailInput) => void;
  lookup: (key: string) => string | null | undefined;
  /** Changes whenever a thumbnail is stored, so the consumers that read the cache render again. */
  revision: number;
}

const ThumbnailContext = createContext<ThumbnailCache | null>(null);
const MAX_CACHED_THUMBNAILS = 128;

function thumbnailKey(input: ThumbnailInput): string {
  return `framed-v2:${(input.textureHashes ?? [input.textureHash]).join(",")}:${input.modelHash ?? "generated"}`;
}

/**
 * One compact-item render queue for the server workspace (mounted by its layout, not the root, so
 * public routes never carry it). A single hidden ItemPreview/WebGL context paints
 * one unique presentation at a time; visible rows receive cached PNG object URLs afterwards.
 */
export function ItemThumbnailProvider({ children }: Readonly<{ children: ReactNode }>) {
  const cache = useRef(new Map<string, string | null>());
  const queued = useRef(new Set<string>());
  const queue = useRef<ThumbnailJob[]>([]);
  const activeRef = useRef<ThumbnailJob | null>(null);
  const urls = useRef(new Set<string>());
  const [active, setActive] = useState<ThumbnailJob | null>(null);
  const [started, setStarted] = useState(false);
  const [revision, setRevision] = useState(0);

  const startNext = useCallback(() => {
    if (activeRef.current) return;
    const next = queue.current.shift() ?? null;
    activeRef.current = next;
    setActive(next);
    if (next) setStarted(true);
  }, []);

  const ensure = useCallback(
    (input: ThumbnailInput) => {
      const key = thumbnailKey(input);
      if (cache.current.has(key) || queued.current.has(key)) return;
      queued.current.add(key);
      queue.current.push({ ...input, key });
      startNext();
    },
    [startNext],
  );

  const complete = useCallback(
    (key: string, blob: Blob | null) => {
      if (activeRef.current?.key !== key) return;
      if (blob) {
        const url = URL.createObjectURL(blob);
        urls.current.add(url);
        cache.current.set(key, url);
      } else {
        cache.current.set(key, null);
      }
      while (cache.current.size > MAX_CACHED_THUMBNAILS) {
        const oldest = cache.current.keys().next().value;
        if (!oldest) break;
        const evicted = cache.current.get(oldest);
        cache.current.delete(oldest);
        if (evicted) {
          URL.revokeObjectURL(evicted);
          urls.current.delete(evicted);
        }
      }
      queued.current.delete(key);
      activeRef.current = null;
      setActive(null);
      setRevision((value) => value + 1);
      queueMicrotask(startNext);
    },
    [startNext],
  );

  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url);
      urls.current.clear();
    },
    [],
  );

  const value = useMemo<ThumbnailCache>(
    () => ({
      ensure,
      lookup: (key) => cache.current.get(key),
      revision,
    }),
    [ensure, revision],
  );

  return (
    <ThumbnailContext.Provider value={value}>
      {children}
      {started ? <ThumbnailRendererHost job={active} onComplete={complete} /> : null}
    </ThumbnailContext.Provider>
  );
}

/** Lazy compact preview. Repeated slots with same hashes reuse one cached rendered image. */
export function ItemThumbnail({
  textureHash,
  textureHashes,
  modelHash,
  className,
}: ThumbnailInput & { className?: string }) {
  const thumbnails = useContext(ThumbnailContext);
  const element = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const key = thumbnailKey({ textureHash, textureHashes, modelHash });
  const url = thumbnails?.lookup(key);

  useEffect(() => {
    const target = element.current;
    if (!target || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting), { rootMargin: "96px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (visible) thumbnails?.ensure({ textureHash, textureHashes, modelHash });
  }, [modelHash, textureHash, textureHashes, thumbnails, visible]);

  return (
    <span ref={element} className={cn("grid place-items-center", className)}>
      {url ? (
        <RawImage src={url} alt="" className="size-full object-contain" style={{ imageRendering: "pixelated" }} />
      ) : (
        <Box className="size-full text-muted-foreground/60" aria-hidden />
      )}
    </span>
  );
}
