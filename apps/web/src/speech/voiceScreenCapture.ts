import type { DesktopVoiceScreenFrame } from "@t3tools/contracts";

const SAMPLE_INTERVAL_MS = 1_200;
const FINGERPRINT_WIDTH = 32;
const FINGERPRINT_HEIGHT = 18;
const SCREEN_DIFF_THRESHOLD = 0.035;
const SUBTLE_DIFF_THRESHOLD = 0.012;
const CURSOR_MOVE_THRESHOLD = 0.14;
const MIN_CHANGE_GAP_MS = 2_000;
const MIN_CURSOR_GAP_MS = 4_000;
const PERIODIC_GAP_MS = 15_000;
const MAX_KEYFRAMES = 12;

export type CapturedScreenKeyframe = {
  readonly elapsedSeconds: number;
  readonly file: File;
};

export type VoiceScreenCaptureResult = {
  readonly files: File[];
  readonly timestampsSeconds: number[];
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

function formatFilenameTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}m${String(secs).padStart(2, "0")}s`;
}

export function buildScreenCaptureSummaryNote(timestampsSeconds: readonly number[]): string {
  if (timestampsSeconds.length === 0) return "";
  const formatted = timestampsSeconds.map(formatCaptureTimestamp).join(", ");
  const countLabel =
    timestampsSeconds.length === 1 ? "1 keyframe" : `${timestampsSeconds.length} keyframes`;
  return `[Screen capture attached: ${countLabel} at ${formatted} — red ring marks cursor position]`;
}

export function isVoiceScreenCaptureSupported(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.desktopBridge?.captureVoiceScreenFrame === "function") return true;
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";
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

async function renderAnnotatedKeyframe(
  bitmap: ImageBitmap,
  elapsedSeconds: number,
  cursorX: number | null,
  cursorY: number | null,
): Promise<File | null> {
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
  return new File([blob], `screen-capture-${formatFilenameTimestamp(elapsedSeconds)}.jpg`, {
    type: "image/jpeg",
    lastModified: Date.now(),
  });
}

export class VoiceScreenCaptureSession {
  private running = false;
  private sampling = false;
  private timer: number | null = null;
  private startedAt = 0;
  private lastKeptAt = 0;
  private lastFingerprint: Uint8Array | null = null;
  private lastCursor: { x: number; y: number } | null = null;
  private keyframes: CapturedScreenKeyframe[] = [];
  private displayStream: MediaStream | null = null;
  private videoElement: HTMLVideoElement | null = null;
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
    this.lastFingerprint = null;
    this.lastCursor = null;
    this.startedAt = Date.now();
    this.lastKeptAt = 0;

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
    void this.sampleOnce(true);
    this.timer = window.setInterval(() => {
      void this.sampleOnce(false);
    }, SAMPLE_INTERVAL_MS);
    return true;
  }

  async stop(): Promise<VoiceScreenCaptureResult> {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    if (this.running) {
      await this.sampleOnce(false, true);
    }
    this.running = false;
    this.releaseDisplayStream();
    const files = this.keyframes.map((frame) => frame.file);
    const timestampsSeconds = this.keyframes.map((frame) => frame.elapsedSeconds);
    return {
      files,
      timestampsSeconds,
      summaryNote: buildScreenCaptureSummaryNote(timestampsSeconds),
    };
  }

  discard(): void {
    this.running = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.releaseDisplayStream();
    this.keyframes = [];
    this.lastFingerprint = null;
    this.lastCursor = null;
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

  private async sampleOnce(force: boolean, isFinal = false): Promise<void> {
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

      const shouldKeep =
        force ||
        this.keyframes.length === 0 ||
        (diff >= SCREEN_DIFF_THRESHOLD && (isFinal || sinceLastMs >= MIN_CHANGE_GAP_MS)) ||
        (cursorDist >= CURSOR_MOVE_THRESHOLD && sinceLastMs >= MIN_CURSOR_GAP_MS) ||
        (diff >= SUBTLE_DIFF_THRESHOLD && sinceLastMs >= PERIODIC_GAP_MS);

      if (!shouldKeep) return;

      const file = await renderAnnotatedKeyframe(
        sample.bitmap,
        elapsedSeconds,
        sample.cursorX,
        sample.cursorY,
      );
      if (!file) return;

      this.lastFingerprint = fp;
      this.lastKeptAt = now;
      if (sample.cursorX !== null && sample.cursorY !== null) {
        this.lastCursor = { x: sample.cursorX, y: sample.cursorY };
      }
      this.keyframes.push({ elapsedSeconds, file });
      if (this.keyframes.length > MAX_KEYFRAMES) {
        // Keep the opening frame and most recent frames; thin out the oldest interior frame.
        this.keyframes.splice(1, 1);
      }
    } finally {
      sample?.bitmap.close();
      this.sampling = false;
    }
  }
}
