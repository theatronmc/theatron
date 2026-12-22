"use client";

import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/components/ui/utils";

type ElectricBorderProps = {
  children: ReactNode;
  color: string;
  speed?: number;
  chaos?: number;
  borderRadius?: number;
  /**
   * How strongly the coloured halo bleeds past the edge (default 0.36, the pricing card's). Rows
   * sitting close together want it lower, or each glow washes into its neighbour.
   */
  glowOpacity?: number;
  className?: string;
};

function resolveColor(color: string) {
  const variable = /^var\((--[^,)]+)\)$/.exec(color)?.[1];
  return variable ? getComputedStyle(document.documentElement).getPropertyValue(variable).trim() : color;
}

/**
 * React Bits' electric canvas border, kept local so the card needs no additional package.
 * Reduced-motion visitors receive a still frame instead of a continuous arc.
 *
 * Each instance owns a canvas and its own animation frame, so a LIST of them costs a list of
 * redraws: use it where a few things need to glow (the pricing shelf, a picker's locked rows),
 * never as a default border.
 */
export function ElectricBorder({
  children,
  color,
  speed = 0.65,
  chaos = 0.08,
  borderRadius = 28,
  glowOpacity = 0.36,
  className,
}: Readonly<ElectricBorderProps>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const animationRef = useRef<number | null>(null);
  const timeRef = useRef(0);
  const lastFrameRef = useRef(0);

  const random = useCallback((value: number) => (Math.sin(value * 12.9898) * 43758.5453) % 1, []);

  const noise = useCallback(
    (x: number, y: number) => {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const a = random(ix + iy * 57);
      const b = random(ix + 1 + iy * 57);
      const c = random(ix + (iy + 1) * 57);
      const d = random(ix + 1 + (iy + 1) * 57);
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      return a * (1 - sx) * (1 - sy) + b * sx * (1 - sy) + c * (1 - sx) * sy + d * sx * sy;
    },
    [random],
  );

  const octavedNoise = useCallback(
    (x: number, time: number, seed: number) => {
      let output = 0;
      let amplitude = chaos;
      let frequency = 10;
      for (let octave = 0; octave < 10; octave += 1) {
        output += amplitude * noise(frequency * x + seed * 100, time * frequency * 0.3);
        frequency *= 1.6;
        amplitude *= 0.7;
      }
      return output;
    },
    [chaos, noise],
  );

  const roundedRectPoint = useCallback(
    (progress: number, left: number, top: number, width: number, height: number, radius: number) => {
      const horizontal = width - radius * 2;
      const vertical = height - radius * 2;
      const arc = (Math.PI * radius) / 2;
      const perimeter = horizontal * 2 + vertical * 2 + arc * 4;
      let distance = progress * perimeter;

      if (distance <= horizontal) return { x: left + radius + distance, y: top };
      distance -= horizontal;
      if (distance <= arc) {
        const angle = -Math.PI / 2 + (distance / arc) * (Math.PI / 2);
        return { x: left + width - radius + radius * Math.cos(angle), y: top + radius + radius * Math.sin(angle) };
      }
      distance -= arc;
      if (distance <= vertical) return { x: left + width, y: top + radius + distance };
      distance -= vertical;
      if (distance <= arc) {
        const angle = (distance / arc) * (Math.PI / 2);
        return {
          x: left + width - radius + radius * Math.cos(angle),
          y: top + height - radius + radius * Math.sin(angle),
        };
      }
      distance -= arc;
      if (distance <= horizontal) return { x: left + width - radius - distance, y: top + height };
      distance -= horizontal;
      if (distance <= arc) {
        const angle = Math.PI / 2 + (distance / arc) * (Math.PI / 2);
        return { x: left + radius + radius * Math.cos(angle), y: top + height - radius + radius * Math.sin(angle) };
      }
      distance -= arc;
      if (distance <= vertical) return { x: left, y: top + height - radius - distance };
      distance -= vertical;
      const angle = Math.PI + (distance / arc) * (Math.PI / 2);
      return { x: left + radius + radius * Math.cos(angle), y: top + radius + radius * Math.sin(angle) };
    },
    [],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    // The path follows the actual card edge instead of floating around its outer perimeter.
    const offset = 8;
    const displacement = 7;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const resolvedColor = resolveColor(color);
    let width = 0;
    let height = 0;

    const resize = () => {
      // `offsetWidth`/`offsetHeight`, NOT `getBoundingClientRect()`: the rect is the VISUAL box and
      // carries every ancestor transform, so a card inside a dialog that springs in from
      // `scale: 0.985` gets measured while shrunk — and a transform never moves the layout box, so
      // the ResizeObserver has nothing to fire on and the arc stays inset from the card forever.
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = container.offsetWidth + offset * 2;
      height = container.offsetHeight + offset * 2;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    const draw = (timestamp: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const delta = lastFrameRef.current ? (timestamp - lastFrameRef.current) / 1000 : 0;
      lastFrameRef.current = timestamp;
      timeRef.current += delta * speed;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      context.strokeStyle = resolvedColor;
      context.lineWidth = 1.2;
      context.lineCap = "round";
      context.lineJoin = "round";

      const borderWidth = width - offset * 2;
      const borderHeight = height - offset * 2;
      const radius = Math.min(borderRadius, borderWidth / 2, borderHeight / 2);
      const samples = Math.max(1, Math.floor((2 * (borderWidth + borderHeight) + 2 * Math.PI * radius) / 2));
      context.beginPath();
      for (let index = 0; index <= samples; index += 1) {
        const progress = index / samples;
        const point = roundedRectPoint(progress, offset, offset, borderWidth, borderHeight, radius);
        const x = point.x + octavedNoise(progress * 8, timeRef.current, 0) * displacement;
        const y = point.y + octavedNoise(progress * 8, timeRef.current, 1) * displacement;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.closePath();
      context.stroke();
    };

    const start = () => {
      cancelAnimationFrame(animationRef.current ?? 0);
      if (motion.matches) {
        draw(performance.now());
        return;
      }
      const frame = (timestamp: number) => {
        draw(timestamp);
        animationRef.current = requestAnimationFrame(frame);
      };
      animationRef.current = requestAnimationFrame(frame);
    };

    const observer = new ResizeObserver(() => {
      resize();
      start();
    });
    resize();
    observer.observe(container);
    motion.addEventListener("change", start);
    start();
    return () => {
      cancelAnimationFrame(animationRef.current ?? 0);
      observer.disconnect();
      motion.removeEventListener("change", start);
    };
  }, [borderRadius, color, octavedNoise, roundedRectPoint, speed]);

  return (
    <div
      ref={containerRef}
      className={cn("relative isolate overflow-visible", className)}
      style={{ "--electric-border-color": color, borderRadius } as CSSProperties}
    >
      <div className="pointer-events-none absolute left-1/2 top-1/2 z-[2] -translate-x-1/2 -translate-y-1/2">
        <canvas ref={canvasRef} className="block" />
      </div>
      {/* The halo is a blurred copy of the box, scaled up. On a TALL card that reads as a glow;
          on a short, wide row the same 32px blur spreads sideways into a visible grey rectangle,
          so a caller with rows passes 0 and keeps the arc alone. */}
      {glowOpacity > 0 ? (
        <div className="pointer-events-none absolute inset-0 z-0 rounded-[inherit]">
          <div
            className="absolute inset-0 -z-[1] scale-110 rounded-[inherit]"
            style={{
              opacity: glowOpacity,
              filter: "blur(32px)",
              background:
                "linear-gradient(-30deg, var(--electric-border-color), transparent, var(--electric-border-color))",
            }}
          />
        </div>
      ) : null}
      <div className="relative z-[1] h-full rounded-[inherit]">{children}</div>
    </div>
  );
}
