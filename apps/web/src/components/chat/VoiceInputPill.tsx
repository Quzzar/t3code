import { memo, useEffect, useRef, type ReactNode } from "react";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";

const WAVEFORM_BAR_COUNT = 24;
const WAVEFORM_RENDER_COUNT = WAVEFORM_BAR_COUNT + 1;
const WAVEFORM_BAR_IDS = Array.from({ length: WAVEFORM_RENDER_COUNT }, (_, index) => String(index));
const WAVEFORM_REST_SCALE = 0.2;
const WAVEFORM_STEP_PX = 4; // 2px bar (w-0.5) + 2px gap (gap-0.5)
const WAVEFORM_STEP_MS = 85;

export const VoiceWaveform = memo(function VoiceWaveform(props: { level: number }) {
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const trackRef = useRef<HTMLDivElement | null>(null);
  const barsRef = useRef<Array<HTMLSpanElement | null>>([]);
  const levelsRef = useRef(Array<number>(WAVEFORM_RENDER_COUNT).fill(0));
  const latestLevelRef = useRef(props.level);
  latestLevelRef.current = props.level;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- continuously scrolls waveform bars leftward so live recording stays visibly active even during silence
  useEffect(() => {
    const applyBars = () => {
      const levels = levelsRef.current;
      barsRef.current.forEach((bar, index) => {
        if (!bar) return;
        const level = levels[index] ?? 0;
        bar.style.opacity = String(0.3 + level * 0.55);
        bar.style.transform = `scaleY(${prefersReducedMotion ? 0.4 : Math.max(WAVEFORM_REST_SCALE, level)})`;
      });
    };

    if (prefersReducedMotion) {
      if (trackRef.current) trackRef.current.style.transform = "translate3d(0, 0, 0)";
      const levels = levelsRef.current;
      levels.copyWithin(0, 1);
      levels[levels.length - 1] = latestLevelRef.current;
      applyBars();
      return;
    }

    let rafId = 0;
    let lastStepAt = performance.now();
    let tick = 0;

    const frame = (now: number) => {
      let elapsed = now - lastStepAt;
      if (elapsed >= WAVEFORM_STEP_MS) {
        const steps = Math.min(4, Math.floor(elapsed / WAVEFORM_STEP_MS));
        const levels = levelsRef.current;
        for (let i = 0; i < steps; i++) {
          tick += 1;
          levels.copyWithin(0, 1);
          const raw = latestLevelRef.current;
          // Subtle traveling baseline ripple during silence so leftward motion is always visible.
          const idleRipple = 0.14 + 0.09 * (0.5 + 0.5 * Math.sin(tick * 0.75));
          levels[levels.length - 1] = raw > 0.03 ? raw : idleRipple;
        }
        applyBars();
        lastStepAt += steps * WAVEFORM_STEP_MS;
        elapsed = Math.max(0, now - lastStepAt);
      }
      const progress = Math.min(1, elapsed / WAVEFORM_STEP_MS);
      if (trackRef.current) {
        trackRef.current.style.transform = `translate3d(${-progress * WAVEFORM_STEP_PX}px, 0, 0)`;
      }
      rafId = window.requestAnimationFrame(frame);
    };

    applyBars();
    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [prefersReducedMotion]);

  return (
    <div aria-hidden className="flex h-4 min-w-0 flex-1 items-center justify-end overflow-hidden">
      <div
        ref={trackRef}
        className="flex h-full items-center gap-0.5 will-change-transform"
      >
        {WAVEFORM_BAR_IDS.map((id, index) => (
          <span
            key={id}
            ref={(bar) => {
              barsRef.current[index] = bar;
            }}
            className="h-full w-0.5 shrink-0 origin-center rounded-full bg-foreground opacity-35"
            style={{ transform: `scaleY(${prefersReducedMotion ? 0.4 : WAVEFORM_REST_SCALE})` }}
          />
        ))}
      </div>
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
