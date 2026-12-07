import { memo, useEffect, useRef, type ReactNode } from "react";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";

const WAVEFORM_BAR_WIDTH = 2;
const WAVEFORM_BAR_GAP = 2.5;
const WAVEFORM_STEP_PX = WAVEFORM_BAR_WIDTH + WAVEFORM_BAR_GAP;
const WAVEFORM_SCROLL_PX_PER_SEC = 28;
const WAVEFORM_REST_HEIGHT_RATIO = 0.2;

export const VoiceWaveform = memo(function VoiceWaveform(props: { level: number }) {
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestLevelRef = useRef(props.level);
  latestLevelRef.current = props.level;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renders a 60fps sub-pixel scrolling waveform on a HiDPI canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const history: number[] = Array.from({ length: 64 }, () => WAVEFORM_REST_HEIGHT_RATIO);
    let offsetPx = 0;
    let smoothedLevel = 0;
    let tick = 0;
    let rafId = 0;
    let lastTime = performance.now();

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1_000));
      lastTime = now;

      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      // Smooth the incoming microphone level so peaks rise quickly and fall gracefully.
      const raw = latestLevelRef.current;
      const alpha = raw > smoothedLevel ? 1 - Math.exp(-dt * 24) : 1 - Math.exp(-dt * 10);
      smoothedLevel += (raw - smoothedLevel) * alpha;

      if (!prefersReducedMotion) {
        offsetPx += WAVEFORM_SCROLL_PX_PER_SEC * dt;
        while (offsetPx >= WAVEFORM_STEP_PX) {
          offsetPx -= WAVEFORM_STEP_PX;
          tick += 1;
          history.shift();
          const idle = 0.16 + 0.05 * (0.5 + 0.5 * Math.sin(tick * 0.45));
          history.push(Math.max(WAVEFORM_REST_HEIGHT_RATIO, smoothedLevel > 0.03 ? smoothedLevel : idle));
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const color = getComputedStyle(canvas).color || "#ffffff";
      ctx.fillStyle = color;

      const visibleBars = Math.ceil(width / WAVEFORM_STEP_PX) + 2;
      const startIndex = Math.max(0, history.length - visibleBars);
      const centerY = height / 2;
      const radius = WAVEFORM_BAR_WIDTH / 2;

      for (let i = startIndex; i < history.length; i++) {
        const fromRight = history.length - 1 - i;
        const x = width - fromRight * WAVEFORM_STEP_PX - offsetPx - WAVEFORM_BAR_WIDTH;
        if (x + WAVEFORM_BAR_WIDTH < 0 || x > width) continue;

        const level = prefersReducedMotion ? 0.4 : (history[i] ?? WAVEFORM_REST_HEIGHT_RATIO);
        const barH = Math.max(WAVEFORM_BAR_WIDTH, level * height);
        const y = centerY - barH / 2;

        // Soft edge fade on left and right so bars glide in/out seamlessly.
        const edgeFade = Math.min(1, Math.max(0, x / 10), Math.max(0, (width - x) / 8));
        ctx.globalAlpha = (0.3 + level * 0.6) * edgeFade;

        ctx.beginPath();
        ctx.roundRect(x, y, WAVEFORM_BAR_WIDTH, barH, radius);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [prefersReducedMotion]);

  return (
    <div aria-hidden className="flex h-4 min-w-0 flex-1 items-center overflow-hidden">
      <canvas ref={canvasRef} className="h-full w-full text-foreground" />
    </div>
  );
});

/**
 * The capsule every dictation state renders in. Its height matches the composer's send button
 * or the `xs` buttons in text-field action rows.
 */
export function VoiceInputPill({
  children,
  tone = "default",
  size = "default",
}: {
  children: ReactNode;
  tone?: "default" | "error";
  size?: "default" | "compact" | undefined;
}) {
  return (
    <div
      data-slot="voice-input-pill"
      className={cn(
        "flex min-w-0 items-center gap-1.5 rounded-full p-0.5 ring-1 ring-inset",
        size === "compact"
          ? // Phones give the capsule its own row so the field's buttons stay together below it.
            "h-7 max-sm:order-first max-sm:basis-full sm:h-6"
          : "h-9 max-w-fit grow-[1.5] basis-0 sm:h-8",
        tone === "error"
          ? "bg-destructive/6 text-destructive ring-destructive/24"
          : "bg-muted/48 ring-border",
      )}
    >
      {children}
    </div>
  );
}
