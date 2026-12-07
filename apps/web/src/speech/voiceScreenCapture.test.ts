import { describe, expect, it } from "vitest";

import {
  scoreKeyframeCandidate,
  selectHighlightKeyframes,
  type HighlightKeyframeCandidate,
  type KeyframeTrigger,
} from "./voiceScreenCapture.ts";

function makeFingerprint(seed: number, noise = 0): Uint8Array {
  const fp = new Uint8Array(32 * 18);
  for (let i = 0; i < fp.length; i++) {
    const base = ((i * 37 + seed * 97) % 200) + 20;
    const jitter = noise > 0 ? ((i + seed) % 3) * noise : 0;
    fp[i] = Math.max(0, Math.min(255, base + jitter));
  }
  return fp;
}

function makeCandidate(
  id: string,
  elapsedSeconds: number,
  trigger: KeyframeTrigger,
  diffFromPrev: number,
  fingerprint: Uint8Array,
): HighlightKeyframeCandidate & { id: string } {
  return {
    id,
    elapsedSeconds,
    trigger,
    importance: scoreKeyframeCandidate(trigger, diffFromPrev),
    fingerprint,
  };
}

describe("selectHighlightKeyframes", () => {
  it("preserves early spoken/visual highlights over clusters of late clicks on the same screen", () => {
    const candidates = [
      makeCandidate("start", 0, "start", 1, makeFingerprint(1)),
      makeCandidate("early-highlight-1", 18, "spoken_cue", 0.22, makeFingerprint(2)),
      makeCandidate("early-scene-2", 45, "scene_change", 0.28, makeFingerprint(3)),
      makeCandidate("mid-highlight-3", 82, "spoken_cue", 0.19, makeFingerprint(4)),
      makeCandidate("mid-scene-4", 110, "scene_change", 0.25, makeFingerprint(5)),
    ];

    // Simulate 16 clicks near the end (2:30 - 3:00) on the same mostly-unchanged screen.
    const lateBaseFp = makeFingerprint(6);
    for (let i = 0; i < 16; i++) {
      const fp = new Uint8Array(lateBaseFp);
      // Tiny local variation (simulating small hover/cursor changes on same screen)
      fp[i % fp.length] = (fp[i % fp.length]! + 4) % 255;
      candidates.push(
        makeCandidate(`late-click-${i}`, 150 + i * 2, "click", i === 0 ? 0.2 : 0.004, fp),
      );
    }

    const selected = selectHighlightKeyframes(candidates, 8);
    const ids = selected.map((frame) => frame.id);

    expect(selected).toHaveLength(8);
    expect(ids).toContain("start");
    expect(ids).toContain("early-highlight-1");
    expect(ids).toContain("early-scene-2");
    expect(ids).toContain("mid-highlight-3");
    expect(ids).toContain("mid-scene-4");

    // Chronological order is preserved.
    for (let i = 1; i < selected.length; i++) {
      expect(selected[i]!.elapsedSeconds).toBeGreaterThanOrEqual(selected[i - 1]!.elapsedSeconds);
    }
  });

  it("drops redundant periodic frames before visually distinct scene changes", () => {
    const idleFp = makeFingerprint(10);
    const candidates = [
      makeCandidate("start", 0, "start", 1, idleFp),
      makeCandidate("periodic-1", 8, "periodic", 0.002, idleFp),
      makeCandidate("periodic-2", 16, "periodic", 0.002, idleFp),
      makeCandidate("scene-a", 24, "scene_change", 0.3, makeFingerprint(20)),
      makeCandidate("periodic-3", 32, "periodic", 0.002, makeFingerprint(20)),
      makeCandidate("scene-b", 40, "scene_change", 0.35, makeFingerprint(30)),
      makeCandidate("periodic-4", 48, "periodic", 0.002, makeFingerprint(30)),
    ];

    const selected = selectHighlightKeyframes(candidates, 3);
    const ids = selected.map((frame) => frame.id);

    expect(ids).toEqual(["start", "scene-a", "scene-b"]);
  });
});
