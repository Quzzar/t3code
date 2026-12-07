import type { DesktopVoiceScreenFrame } from "@t3tools/contracts";

const SAMPLE_INTERVAL_MS = 750;
const FINGERPRINT_WIDTH = 32;
const FINGERPRINT_HEIGHT = 18;
const SCREEN_DIFF_THRESHOLD = 0.018;
const CURSOR_MOVE_THRESHOLD = 0.09;
const MIN_CHANGE_GAP_MS = 1_500;
const MIN_CURSOR_GAP_MS = 2_500;
const MIN_TRIGGER_GAP_MS = 1_400;
const PERIODIC_GAP_MS = 8_000;
const MAX_KEYFRAMES = 16;
const MAX_CANDIDATE_KEYFRAMES = 80;
const MAJOR_SCENE_DIFF_THRESHOLD = 0.06;

const VISUAL_CUE_PATTERN =
  /\b(this|here|that|look|see|click|clicked|clicking|highlight|highlighted|highlighting|button|icon|screen|right there|shows|showing|top|bottom|left|right|above|below|window|tab|page)\b/i;

export type KeyframeTrigger =
  | "start"
  | "spoken_cue"
  | "scene_change"
  | "click"
  | "cursor_move"
  | "periodic"
  | "final";

export type CapturedScreenKeyframe = {
  readonly elapsedSeconds: number;
  readonly filename: string;
  readonly file: File;
  readonly fingerprint: Uint8Array;
  readonly importance: number;
  readonly trigger: KeyframeTrigger;
};

export interface HighlightKeyframeCandidate {
  readonly elapsedSeconds: number;
  readonly fingerprint: Uint8Array;
  readonly importance: number;
  readonly trigger: KeyframeTrigger;
}

export type TranscriptProgressPoint = {
  readonly elapsedSeconds: number;
  readonly wordCount: number;
};

export type VoiceScreenCaptureResult = {
  readonly files: File[];
  readonly timestampsSeconds: number[];
  readonly filenames: string[];
  readonly durationSeconds: number;
  readonly transcriptProgress: readonly TranscriptProgressPoint[];
  readonly summaryNote: string;
};

type RawSample = {
  readonly bitmap: ImageBitmap;
  readonly cursorX: number | null;
  readonly cursorY: number | null;
};

export function formatCaptureTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatCaptureFilename(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `screen-capture-${String(mins).padStart(2, "0")}m${String(secs).padStart(2, "0")}s.jpg`;
}

export function buildScreenCaptureSummaryNote(timestampsSeconds: readonly number[]): string {
  if (timestampsSeconds.length === 0) return "";
  const formatted = timestampsSeconds.map(formatCaptureTimestamp).join(", ");
  const countLabel =
    timestampsSeconds.length === 1 ? "1 keyframe" : `${timestampsSeconds.length} keyframes`;
  return `[Screen capture: ${countLabel} at ${formatted} — red ring marks cursor position]`;
}

export function hasSpokenVisualCue(newText: string): boolean {
  return VISUAL_CUE_PATTERN.test(newText);
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function interpolateSecondsForWordIndex(
  wordIndex: number,
  totalWords: number,
  durationSeconds: number,
  progress: readonly TranscriptProgressPoint[],
): number {
  if (totalWords <= 1 || durationSeconds <= 0) return 0;
  if (progress.length >= 2) {
    const maxObservedWords = progress[progress.length - 1]!.wordCount;
    const scaledWord =
      maxObservedWords > 0 ? (wordIndex / totalWords) * maxObservedWords : wordIndex;
    for (let i = 1; i < progress.length; i++) {
      const prev = progress[i - 1]!;
      const curr = progress[i]!;
      if (scaledWord <= curr.wordCount) {
        const span = Math.max(1, curr.wordCount - prev.wordCount);
        const ratio = Math.max(0, Math.min(1, (scaledWord - prev.wordCount) / span));
        return prev.elapsedSeconds + ratio * (curr.elapsedSeconds - prev.elapsedSeconds);
      }
    }
    return progress[progress.length - 1]!.elapsedSeconds;
  }
  return (wordIndex / totalWords) * durationSeconds;
}

function findNearestKeyframeIndex(targetSeconds: number, timestamps: readonly number[]): number {
  if (timestamps.length <= 1) return 0;
  let bestIndex = 0;
  let bestDelta = Math.abs(timestamps[0]! - targetSeconds);
  for (let i = 1; i < timestamps.length; i++) {
    const delta = Math.abs(timestamps[i]! - targetSeconds);
    if (delta < bestDelta) {
      bestDelta = delta;
      bestIndex = i;
    }
  }
  return bestIndex;
}

/**
 * Aligns spoken sentences in the final transcript to the exact timestamped screen capture frames
 * so the AI knows which screenshot corresponds to what the user was saying at that moment.
 */
export function alignTranscriptWithKeyframes(
  transcript: string,
  capture: VoiceScreenCaptureResult,
): string {
  const cleaned = transcript.trim();
  if (!cleaned || capture.timestampsSeconds.length === 0) return transcript;

  // Split into natural sentences while keeping punctuation intact.
  const rawSentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (rawSentences.length === 0) return transcript;

  const totalWords = rawSentences.reduce((sum, sentence) => sum + countWords(sentence), 0);
  const groups: Array<{ frameIndex: number; sentences: string[] }> = [];
  let runningWords = 0;

  for (const sentence of rawSentences) {
    const sentenceWords = countWords(sentence);
    const midpointWord = runningWords + sentenceWords * 0.5;
    runningWords += sentenceWords;
    const spokenSeconds = interpolateSecondsForWordIndex(
      midpointWord,
      totalWords,
      capture.durationSeconds,
      capture.transcriptProgress,
    );
    const frameIndex = findNearestKeyframeIndex(spokenSeconds, capture.timestampsSeconds);
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && lastGroup.frameIndex === frameIndex) {
      lastGroup.sentences.push(sentence);
    } else {
      groups.push({ frameIndex, sentences: [sentence] });
    }
  }

  const lines = groups.map(({ frameIndex, sentences }) => {
    const ts = formatCaptureTimestamp(capture.timestampsSeconds[frameIndex] ?? 0);
    const filename = capture.filenames[frameIndex] ?? formatCaptureFilename(0);
    return `[${ts} · ${filename}] ${sentences.join(" ")}`;
  });

  return `[Voice-to-text]\n${lines.join("\n")}\n\n${capture.summaryNote}`;
}

export function prependVoiceToTextTag(text: string): string {
  const trimmed = text.trimStart();
  if (!trimmed || trimmed.startsWith("[Voice-to-text]")) return text;
  return `[Voice-to-text] ${text}`;
}

export function isVoiceScreenCaptureSupported(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.desktopBridge?.captureVoiceScreenFrame === "function") return true;
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function"
  );
}

function decodeBase64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function computeFingerprint(
  bitmap: ImageBitmap,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
): Uint8Array {
  ctx.drawImage(bitmap, 0, 0, FINGERPRINT_WIDTH, FINGERPRINT_HEIGHT);
  const data = ctx.getImageData(0, 0, FINGERPRINT_WIDTH, FINGERPRINT_HEIGHT).data;
  const gray = new Uint8Array(FINGERPRINT_WIDTH * FINGERPRINT_HEIGHT);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 1) {
    gray[j] = Math.round(0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!);
  }
  return gray;
}

function fingerprintDiff(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 1;
  let total = 0;
  for (let i = 0; i < len; i++) {
    total += Math.abs(a[i]! - b[i]!);
  }
  return total / (len * 255);
}

export function scoreKeyframeCandidate(trigger: KeyframeTrigger, diffFromPrev: number): number {
  const clampedDiff = Math.max(0, Math.min(1, diffFromPrev));
  switch (trigger) {
    case "start":
      return 6.0;
    case "spoken_cue":
      return 3.8 + Math.min(2.5, clampedDiff * 18);
    case "scene_change":
      return clampedDiff >= MAJOR_SCENE_DIFF_THRESHOLD
        ? 3.2 + Math.min(3.0, clampedDiff * 20)
        : 1.6 + Math.min(2.5, clampedDiff * 20);
    case "click":
      return 1.5 + Math.min(3.0, clampedDiff * 20);
    case "cursor_move":
      return 0.9 + Math.min(1.5, clampedDiff * 15);
    case "final":
      return clampedDiff >= SCREEN_DIFF_THRESHOLD ? 2.0 + Math.min(2.0, clampedDiff * 15) : 0.4;
    case "periodic":
    default:
      return 0.25 + Math.min(1.0, clampedDiff * 15);
  }
}

/**
 * Selects up to `maxKeyframes` highlights across the full recording timeline by balancing
 * frame importance (spoken cues, visual scene changes, clicks), visual novelty relative to
 * neighboring surviving frames, and temporal spread. This prevents clusters of late clicks
 * on an unchanged screen from evicting earlier highlights.
 */
export function selectHighlightKeyframes<T extends HighlightKeyframeCandidate>(
  candidates: readonly T[],
  maxKeyframes: number = MAX_KEYFRAMES,
): T[] {
  if (candidates.length <= maxKeyframes) {
    return [...candidates];
  }
  if (maxKeyframes <= 0) {
    return [];
  }
  if (maxKeyframes === 1) {
    return [candidates[0]!];
  }

  const selected = [...candidates];
  const firstTs = selected[0]!.elapsedSeconds;
  const lastTs = selected[selected.length - 1]!.elapsedSeconds;
  const totalDuration = Math.max(1, lastTs - firstTs);
  const idealGap = totalDuration / maxKeyframes;

  while (selected.length > maxKeyframes) {
    let worstIdx = 1;
    let worstScore = Number.POSITIVE_INFINITY;

    // Index 0 is always anchored as the opening context frame.
    for (let i = 1; i < selected.length; i++) {
      const current = selected[i]!;
      const prev = selected[i - 1]!;
      const next = i < selected.length - 1 ? selected[i + 1]! : null;

      const diffPrev = fingerprintDiff(current.fingerprint, prev.fingerprint);
      const diffNext = next ? fingerprintDiff(current.fingerprint, next.fingerprint) : diffPrev;
      const minNeighborDiff = Math.min(diffPrev, diffNext);
      const visualNovelty = Math.min(1, minNeighborDiff / 0.08);

      const gapPrev = Math.max(0, current.elapsedSeconds - prev.elapsedSeconds);
      const gapNext = next ? Math.max(0, next.elapsedSeconds - current.elapsedSeconds) : gapPrev;
      const minGap = Math.min(gapPrev, gapNext);
      const temporalSpread = Math.min(1.5, minGap / Math.max(1, idealGap));

      // Keep the very last frame only if it brings meaningful visual novelty.
      const endAnchorBonus = !next && minNeighborDiff >= SCREEN_DIFF_THRESHOLD ? 0.6 : 0;

      const keepScore =
        current.importance * (0.45 + 0.55 * visualNovelty) +
        visualNovelty * 2.2 +
        temporalSpread * 1.4 +
        endAnchorBonus;

      if (keepScore < worstScore) {
        worstScore = keepScore;
        worstIdx = i;
      }
    }

    selected.splice(worstIdx, 1);
  }

  return selected;
}

async function renderAnnotatedKeyframe(
  bitmap: ImageBitmap,
  elapsedSeconds: number,
  cursorX: number | null,
  cursorY: number | null,
): Promise<{ file: File; filename: string } | null> {
  const maxWidth = 1280;
  const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.drawImage(bitmap, 0, 0, width, height);

  // Draw cursor highlight ring when cursor coordinates are available.
  if (cursorX !== null && cursorY !== null) {
    const cx = cursorX * width;
    const cy = cursorY * height;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = "#ef4444";
    ctx.fill();
    ctx.restore();
  }

  // Draw compact timestamp pill in top-left corner.
  const label = formatCaptureTimestamp(elapsedSeconds);
  ctx.save();
  ctx.font = "600 18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  const textWidth = ctx.measureText(label).width;
  const padX = 10;
  const badgeW = textWidth + padX * 2;
  const badgeH = 28;
  const x = 12;
  const y = 12;
  ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
  ctx.beginPath();
  ctx.roundRect(x, y, badgeW, badgeH, 6);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + padX, y + badgeH / 2 + 0.5);
  ctx.restore();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((result) => resolve(result), "image/jpeg", 0.8),
  );
  if (!blob) return null;
  const filename = formatCaptureFilename(elapsedSeconds);
  const file = new File([blob], filename, {
    type: "image/jpeg",
    lastModified: Date.now(),
  });
  return { file, filename };
}

export class VoiceScreenCaptureSession {
  private running = false;
  private sampling = false;
  private timer: number | null = null;
  private startedAt = 0;
  private lastKeptAt = 0;
  private lastTriggerAt = 0;
  private lastFingerprint: Uint8Array | null = null;
  private lastCursor: { x: number; y: number } | null = null;
  private keyframes: CapturedScreenKeyframe[] = [];
  private transcriptProgress: TranscriptProgressPoint[] = [];
  private lastPreviewText = "";
  private displayStream: MediaStream | null = null;
  private videoElement: HTMLVideoElement | null = null;
  private removeInteractionListeners: (() => void) | null = null;
  private readonly fpCanvas: HTMLCanvasElement;
  private readonly fpCtx: CanvasRenderingContext2D | null;

  constructor() {
    this.fpCanvas = document.createElement("canvas");
    this.fpCanvas.width = FINGERPRINT_WIDTH;
    this.fpCanvas.height = FINGERPRINT_HEIGHT;
    this.fpCtx = this.fpCanvas.getContext("2d", { willReadFrequently: true });
  }

  async start(): Promise<boolean> {
    if (this.running) return true;
    this.keyframes = [];
    this.transcriptProgress = [{ elapsedSeconds: 0, wordCount: 0 }];
    this.lastPreviewText = "";
    this.lastFingerprint = null;
    this.lastCursor = null;
    this.startedAt = Date.now();
    this.lastKeptAt = 0;
    this.lastTriggerAt = 0;

    if (typeof window.desktopBridge?.captureVoiceScreenFrame !== "function") {
      if (!navigator.mediaDevices?.getDisplayMedia) return false;
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 2, max: 5 } },
          audio: false,
        });
        this.displayStream = stream;
        const video = document.createElement("video");
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        this.videoElement = video;
      } catch {
        return false;
      }
    }

    this.running = true;
    this.attachInteractionListeners();
    void this.sampleOnce({ force: true, trigger: "start" });
    this.timer = window.setInterval(() => {
      void this.sampleOnce({ force: false });
    }, SAMPLE_INTERVAL_MS);
    return true;
  }

  /** Records live spoken text progress and immediately captures a frame on visual cue words. */
  recordTranscriptPreview(previewText: string): void {
    if (!this.running) return;
    const trimmed = previewText.trim();
    if (!trimmed || trimmed === this.lastPreviewText) return;
    const added = trimmed.startsWith(this.lastPreviewText)
      ? trimmed.slice(this.lastPreviewText.length)
      : trimmed;
    this.lastPreviewText = trimmed;
    const elapsedSeconds = Math.max(0, (Date.now() - this.startedAt) / 1_000);
    const wordCount = countWords(trimmed);
    const prev = this.transcriptProgress[this.transcriptProgress.length - 1];
    if (!prev || wordCount > prev.wordCount) {
      this.transcriptProgress.push({ elapsedSeconds, wordCount });
    }
    if (hasSpokenVisualCue(added)) {
      this.triggerMoment("spoken_cue");
    }
  }

  /** Immediately captures a candidate keyframe (throttled) for clicks, selections, or spoken cues. */
  triggerMoment(trigger: "click" | "spoken_cue" = "click"): void {
    if (!this.running) return;
    const now = Date.now();
    if (now - this.lastTriggerAt < MIN_TRIGGER_GAP_MS) return;
    this.lastTriggerAt = now;
    void this.sampleOnce({ force: true, trigger });
  }

  async stop(): Promise<VoiceScreenCaptureResult> {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.detachInteractionListeners();
    if (this.running) {
      await this.sampleOnce({ force: false, trigger: "final", isFinal: true });
    }
    this.running = false;
    this.releaseDisplayStream();
    const durationSeconds = Math.max(0, (Date.now() - this.startedAt) / 1_000);
    const selected = selectHighlightKeyframes(this.keyframes, MAX_KEYFRAMES);
    this.keyframes = selected;
    const files = selected.map((frame) => frame.file);
    const timestampsSeconds = selected.map((frame) => frame.elapsedSeconds);
    const filenames = selected.map((frame) => frame.filename);
    return {
      files,
      timestampsSeconds,
      filenames,
      durationSeconds,
      transcriptProgress: [...this.transcriptProgress],
      summaryNote: buildScreenCaptureSummaryNote(timestampsSeconds),
    };
  }

  discard(): void {
    this.running = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.detachInteractionListeners();
    this.releaseDisplayStream();
    this.keyframes = [];
    this.transcriptProgress = [];
    this.lastPreviewText = "";
    this.lastFingerprint = null;
    this.lastCursor = null;
  }

  private attachInteractionListeners(): void {
    if (typeof window === "undefined") return;
    const onPointerDown = () => {
      // Slight delay lets hover/click UI feedback paint before capturing.
      window.setTimeout(() => this.triggerMoment(), 120);
    };
    const onMouseUp = () => {
      const selected = window.getSelection?.()?.toString().trim() ?? "";
      if (selected.length > 0) {
        window.setTimeout(() => this.triggerMoment(), 80);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("mouseup", onMouseUp, true);
    this.removeInteractionListeners = () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("mouseup", onMouseUp, true);
    };
  }

  private detachInteractionListeners(): void {
    this.removeInteractionListeners?.();
    this.removeInteractionListeners = null;
  }

  private releaseDisplayStream(): void {
    if (this.videoElement) {
      this.videoElement.srcObject = null;
      this.videoElement = null;
    }
    if (this.displayStream) {
      for (const track of this.displayStream.getTracks()) track.stop();
      this.displayStream = null;
    }
  }

  private async grabSample(): Promise<RawSample | null> {
    const captureDesktop = window.desktopBridge?.captureVoiceScreenFrame;
    if (typeof captureDesktop === "function") {
      const frame: DesktopVoiceScreenFrame | null = await captureDesktop().catch(() => null);
      if (!frame) return null;
      const blob = decodeBase64ToBlob(frame.jpegBase64, "image/jpeg");
      const bitmap = await createImageBitmap(blob);
      return {
        bitmap,
        cursorX: frame.cursorX,
        cursorY: frame.cursorY,
      };
    }
    const video = this.videoElement;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return null;
    const bitmap = await createImageBitmap(video);
    return { bitmap, cursorX: null, cursorY: null };
  }

  private async sampleOnce(options: {
    force: boolean;
    trigger?: KeyframeTrigger;
    isFinal?: boolean;
  }): Promise<void> {
    const { force, trigger: explicitTrigger, isFinal = false } = options;
    if ((!this.running && !isFinal) || this.sampling || !this.fpCtx) return;
    this.sampling = true;
    let sample: RawSample | null = null;
    try {
      sample = await this.grabSample();
      if (!sample) return;
      const now = Date.now();
      const elapsedSeconds = Math.max(0, Math.round((now - this.startedAt) / 1_000));
      const fp = computeFingerprint(sample.bitmap, this.fpCanvas, this.fpCtx);
      const diff = this.lastFingerprint ? fingerprintDiff(this.lastFingerprint, fp) : 1;
      const sinceLastMs = this.lastKeptAt > 0 ? now - this.lastKeptAt : Number.POSITIVE_INFINITY;
      const cursorDist =
        sample.cursorX !== null && sample.cursorY !== null && this.lastCursor
          ? Math.hypot(sample.cursorX - this.lastCursor.x, sample.cursorY - this.lastCursor.y)
          : 0;

      const isVisualChange =
        diff >= SCREEN_DIFF_THRESHOLD && (isFinal || sinceLastMs >= MIN_CHANGE_GAP_MS);
      const isCursorMove = cursorDist >= CURSOR_MOVE_THRESHOLD && sinceLastMs >= MIN_CURSOR_GAP_MS;
      const isPeriodic = sinceLastMs >= PERIODIC_GAP_MS;

      const shouldKeep =
        force || this.keyframes.length === 0 || isVisualChange || isCursorMove || isPeriodic;

      if (!shouldKeep) return;

      const resolvedTrigger: KeyframeTrigger =
        explicitTrigger ??
        (this.keyframes.length === 0
          ? "start"
          : isVisualChange
            ? "scene_change"
            : isCursorMove
              ? "cursor_move"
              : "periodic");
      const importance = scoreKeyframeCandidate(resolvedTrigger, diff);

      // Avoid duplicate filename if two triggers land in the exact same second.
      const lastFrame = this.keyframes[this.keyframes.length - 1];
      if (lastFrame && lastFrame.elapsedSeconds === elapsedSeconds && !force) return;

      const rendered = await renderAnnotatedKeyframe(
        sample.bitmap,
        elapsedSeconds,
        sample.cursorX,
        sample.cursorY,
      );
      if (!rendered) return;

      this.lastFingerprint = fp;
      this.lastKeptAt = now;
      if (sample.cursorX !== null && sample.cursorY !== null) {
        this.lastCursor = { x: sample.cursorX, y: sample.cursorY };
      }

      // If a forced trigger lands on the same second as the previous frame, replace it with the fresher capture
      // while preserving the stronger importance score.
      if (lastFrame && lastFrame.elapsedSeconds === elapsedSeconds) {
        const keepStrongerTrigger = importance >= lastFrame.importance;
        this.keyframes[this.keyframes.length - 1] = {
          elapsedSeconds,
          filename: rendered.filename,
          file: rendered.file,
          fingerprint: fp,
          importance: Math.max(importance, lastFrame.importance),
          trigger: keepStrongerTrigger ? resolvedTrigger : lastFrame.trigger,
        };
      } else {
        this.keyframes.push({
          elapsedSeconds,
          filename: rendered.filename,
          file: rendered.file,
          fingerprint: fp,
          importance,
          trigger: resolvedTrigger,
        });
      }

      if (this.keyframes.length > MAX_CANDIDATE_KEYFRAMES) {
        this.keyframes = selectHighlightKeyframes(this.keyframes, MAX_CANDIDATE_KEYFRAMES);
      }
    } finally {
      sample?.bitmap.close();
      this.sampling = false;
    }
  }
}

type GlobalScreenCaptureEntry = {
  session: VoiceScreenCaptureSession | null;
  stopping: Promise<VoiceScreenCaptureResult> | null;
  result: VoiceScreenCaptureResult | null;
};

const globalCaptures = new Map<string, GlobalScreenCaptureEntry>();

function getOrCreateEntry(ownerKey: string): GlobalScreenCaptureEntry {
  let entry = globalCaptures.get(ownerKey);
  if (!entry) {
    entry = { session: null, stopping: null, result: null };
    globalCaptures.set(ownerKey, entry);
  }
  return entry;
}

export async function startGlobalVoiceScreenCapture(ownerKey: string): Promise<boolean> {
  discardGlobalVoiceScreenCapture(ownerKey);
  const entry = getOrCreateEntry(ownerKey);
  const session = new VoiceScreenCaptureSession();
  entry.session = session;
  const started = await session.start();
  if (!started) {
    discardGlobalVoiceScreenCapture(ownerKey);
    return false;
  }
  return true;
}

export function stopGlobalVoiceScreenCapture(
  ownerKey: string,
): Promise<VoiceScreenCaptureResult> | null {
  const entry = globalCaptures.get(ownerKey);
  if (!entry) return null;
  if (entry.session) {
    const active = entry.session;
    entry.session = null;
    const stopping = active.stop().then((result) => {
      entry.result = result.files.length > 0 ? result : null;
      return result;
    });
    entry.stopping = stopping;
    return stopping;
  }
  return entry.stopping;
}

export function discardGlobalVoiceScreenCapture(ownerKey: string): void {
  const entry = globalCaptures.get(ownerKey);
  if (!entry) return;
  entry.session?.discard();
  globalCaptures.delete(ownerKey);
}

export function recordGlobalVoiceTranscriptPreview(ownerKey: string, previewText: string): void {
  globalCaptures.get(ownerKey)?.session?.recordTranscriptPreview(previewText);
}

export function peekGlobalVoiceScreenCaptureResult(
  ownerKey: string,
): VoiceScreenCaptureResult | null {
  return globalCaptures.get(ownerKey)?.result ?? null;
}

export function consumeGlobalVoiceScreenCapture(ownerKey: string): void {
  const entry = globalCaptures.get(ownerKey);
  if (!entry) return;
  entry.result = null;
  entry.stopping = null;
  if (!entry.session) globalCaptures.delete(ownerKey);
}

export function hasActiveGlobalVoiceScreenCapture(ownerKey: string): boolean {
  return Boolean(globalCaptures.get(ownerKey)?.session);
}
