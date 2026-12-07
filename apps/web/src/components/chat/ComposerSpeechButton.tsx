import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { speechModelDownloadPercent } from "@t3tools/shared/speech";
import { msg, useGT, useMessages } from "gt-react";
import { CheckIcon, MicIcon, XIcon } from "lucide-react";
import { useEffect, useState, type PointerEvent, type ReactElement } from "react";

import { VoiceInputErrorPill } from "./VoiceInputErrorPill";
import { VoiceInputPill, VoiceWaveform } from "./VoiceInputPill";
import { m, type MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

type DownloadProgress = { downloaded: number; total: number } | null;

const keepFocus = (event: PointerEvent) => event.preventDefault();

function CameraViewfinderIcon(props: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 640 640"
      aria-hidden="true"
      className={cn("size-4", props.className)}
    >
      <path
        fill="currentColor"
        d="M128 64L200 64C213.3 64 224 74.7 224 88C224 101.3 213.3 112 200 112L128 112C119.2 112 112 119.2 112 128L112 200C112 213.3 101.3 224 88 224C74.7 224 64 213.3 64 200L64 128C64 92.7 92.7 64 128 64zM440 64L512 64C547.3 64 576 92.7 576 128L576 200C576 213.3 565.3 224 552 224C538.7 224 528 213.3 528 200L528 128C528 119.2 520.8 112 512 112L440 112C426.7 112 416 101.3 416 88C416 74.7 426.7 64 440 64zM112 440L112 512C112 520.8 119.2 528 128 528L200 528C213.3 528 224 538.7 224 552C224 565.3 213.3 576 200 576L128 576C92.7 576 64 547.3 64 512L64 440C64 426.7 74.7 416 88 416C101.3 416 112 426.7 112 440zM576 440L576 512C576 547.3 547.3 576 512 576L440 576C426.7 576 416 565.3 416 552C416 538.7 426.7 528 440 528L512 528C520.8 528 528 520.8 528 512L528 440C528 426.7 538.7 416 552 416C565.3 416 576 426.7 576 440zM237.8 184.2C244.1 169.5 258.6 160 274.6 160L365.5 160C381.5 160 396 169.5 402.3 184.2L405.6 192L416.1 192C451.4 192 480.1 220.7 480.1 256L480.1 384C480.1 419.3 451.4 448 416.1 448L224.1 448C188.8 448 160.1 419.3 160.1 384L160.1 256C160.1 220.7 188.8 192 224.1 192L234.6 192L237.9 184.2zM279.8 208L272.3 225.5C268.5 234.3 259.8 240 250.2 240L224 240C215.2 240 208 247.2 208 256L208 384C208 392.8 215.2 400 224 400L416 400C424.8 400 432 392.8 432 384L432 256C432 247.2 424.8 240 416 240L389.7 240C380.1 240 371.4 234.3 367.6 225.5L360.1 208L279.7 208zM264 320C264 289.1 289.1 264 320 264C350.9 264 376 289.1 376 320C376 350.9 350.9 376 320 376C289.1 376 264 350.9 264 320z"
      />
    </svg>
  );
}

/** One short status line per phase; also mirrored into the preview annotation editor. */
export function resolveSpeechPresentation(
  state: VoiceInputState,
  progress: DownloadProgress,
  resolve: MessageResolver = m,
): { status: string | null; active: boolean } {
  switch (state.phase) {
    case "idle":
      return { status: null, active: false };
    case "error":
      return { status: state.error ?? resolve(msg("Voice input failed")), active: false };
    case "preparing":
      return {
        status: progress
          ? resolve(
              msg`Downloading model ${{
                percent: speechModelDownloadPercent(
                  progress.downloaded,
                  Math.max(1, progress.total),
                ),
              }}%`,
            )
          : resolve(msg("Starting…")),
        active: true,
      };
    case "recording":
      return {
        status: resolve(msg({ context: "voice input status" })`Recording`),
        active: true,
      };
    case "transcribing":
      return { status: resolve(msg("Transcribing…")), active: true };
    case "post-processing":
      return { status: resolve(msg("Cleaning up…")), active: true };
  }
}

function formatElapsed(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function RecordingStatus(props: {
  level: number;
  preparing: boolean;
  capturingScreen?: boolean | undefined;
  recordingStartedAt?: number | null | undefined;
  recordingLimitSeconds?: number | undefined;
}) {
  const { preparing, recordingStartedAt } = props;
  const [elapsedSeconds, setElapsedSeconds] = useState(() =>
    recordingStartedAt ? Math.max(0, Math.floor((Date.now() - recordingStartedAt) / 1_000)) : 0,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the timer displaying the native recording duration
  useEffect(() => {
    if (preparing) return;
    const startedAt = recordingStartedAt ?? Date.now();
    const timer = window.setInterval(
      () => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1_000)),
      250,
    );
    return () => window.clearInterval(timer);
  }, [preparing, recordingStartedAt]);

  return (
    <>
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          preparing ? "bg-muted-foreground/40" : "bg-destructive",
        )}
      />
      {props.capturingScreen ? (
        <CameraViewfinderIcon className="size-3.5 shrink-0 text-destructive" />
      ) : null}
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {formatElapsed(preparing ? 0 : elapsedSeconds)}
        {props.recordingLimitSeconds !== undefined
          ? ` / ${formatElapsed(props.recordingLimitSeconds)}`
          : ""}
      </span>
      <div className="me-1.5 flex w-16 min-w-0 shrink grow">
        <VoiceWaveform level={props.level} />
      </div>
    </>
  );
}

function ShortcutTooltip(props: {
  label: string;
  shortcut?: string | null | undefined;
  children: ReactElement;
}) {
  return (
    <SharedTooltipTrigger
      render={props.children}
      label={
        <>
          {props.label}
          {props.shortcut ? ` (${props.shortcut})` : ""}
        </>
      }
    />
  );
}

export function ComposerSpeechButton(props: {
  state: VoiceInputState;
  shortcutLabel?: string | null;
  disabled?: boolean;
  /** Compact matches the `xs` buttons beside text-field editors. */
  size?: "default" | "compact";
  onStart(): void;
  onStartWithCapture?: (() => void) | undefined;
}) {
  const gt = useGT();
  if (props.state.phase !== "idle") return null;
  const label = gt`Start voice input`;
  const captureLabel = gt`Start voice + screen capture`;

  return (
    <>
      <ShortcutTooltip label={label} shortcut={props.shortcutLabel}>
        <Button
          type="button"
          size={props.size === "compact" ? "icon-xs" : "icon-sm"}
          variant="ghost"
          aria-label={label}
          disabled={props.disabled}
          onPointerDown={keepFocus}
          onClick={() => {
            if (!props.disabled) props.onStart();
          }}
          className="shrink-0"
        >
          <MicIcon />
        </Button>
      </ShortcutTooltip>
      {props.onStartWithCapture ? (
        <ShortcutTooltip label={captureLabel}>
          <Button
            type="button"
            size={props.size === "compact" ? "icon-xs" : "icon-sm"}
            variant="ghost"
            aria-label={captureLabel}
            disabled={props.disabled}
            onPointerDown={keepFocus}
            onClick={() => {
              if (!props.disabled) props.onStartWithCapture?.();
            }}
            className="shrink-0"
          >
            <CameraViewfinderIcon />
          </Button>
        </ShortcutTooltip>
      ) : null}
    </>
  );
}

export function ComposerSpeechRecordingPill(props: {
  state: VoiceInputState;
  progress: DownloadProgress;
  finishShortcutLabel?: string | null;
  cancelShortcutLabel?: string | null;
  level: number;
  capturingScreen?: boolean | undefined;
  recordingStartedAt?: number | null | undefined;
  recordingLimitSeconds?: number | undefined;
  /** Compact matches the `xs` buttons beside text-field editors. */
  size?: "default" | "compact";
  onStart(): void;
  disabled?: boolean;
  onStop(): void;
  onCancel(): void;
  onSkipPostProcessing(): void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { phase } = props.state;
  const compact = props.size === "compact";
  if (phase === "error") {
    return (
      <VoiceInputErrorPill
        size={props.size}
        error={props.state.error}
        errorAction={props.state.errorAction}
        errorCode={props.state.errorCode}
        disabled={props.disabled ?? false}
        cancelShortcutLabel={props.cancelShortcutLabel ?? null}
        onRetry={props.onStart}
        onDismiss={props.onCancel}
      />
    );
  }
  const presentation = resolveSpeechPresentation(props.state, props.progress, m);
  if (!presentation.active) return null;
  const recording = phase === "recording";
  const starting = phase === "preparing" && props.progress === null;
  const showRecordingLayout = starting || recording;
  const trailing = showRecordingLayout || phase === "post-processing";

  return (
    <VoiceInputPill size={props.size}>
      <ShortcutTooltip label={gt`Cancel voice input`} shortcut={props.cancelShortcutLabel}>
        <Button
          type="button"
          size={compact ? "icon-xs-pill" : "icon-sm-pill"}
          variant="ghost"
          aria-label={gt`Cancel voice input`}
          onPointerDown={keepFocus}
          onClick={props.onCancel}
          className="shrink-0"
        >
          <XIcon />
        </Button>
      </ShortcutTooltip>
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 overflow-hidden",
          !trailing && "pe-2.5",
        )}
        role="status"
        aria-live={recording ? "off" : "polite"}
        aria-label={presentation.status ?? undefined}
      >
        {showRecordingLayout ? (
          <>
            {starting && <span className="sr-only">{presentation.status}</span>}
            <RecordingStatus
              preparing={starting}
              level={starting ? 0 : props.level}
              capturingScreen={props.capturingScreen}
              recordingStartedAt={props.recordingStartedAt}
              recordingLimitSeconds={props.recordingLimitSeconds}
            />
          </>
        ) : (
          <>
            <Spinner aria-hidden size="sm" tone="muted" className="shrink-0" />
            <span className="min-w-0 truncate text-sm text-muted-foreground">
              {presentation.status}
            </span>
          </>
        )}
      </div>
      {phase === "post-processing" ? (
        <Button
          type="button"
          size={compact ? "xs-pill" : "sm-pill"}
          variant="ghost"
          onPointerDown={keepFocus}
          onClick={props.onSkipPostProcessing}
          className="shrink-0"
        >
          {gt({ context: "verb, skips cleaning up the transcript" })`Skip`}
        </Button>
      ) : showRecordingLayout ? (
        <ShortcutTooltip label={gt`Finish voice input`} shortcut={props.finishShortcutLabel}>
          <Button
            type="button"
            size={compact ? "icon-xs-pill" : "icon-sm-pill"}
            aria-label={gt`Finish voice input`}
            disabled={starting}
            onPointerDown={keepFocus}
            onClick={props.onStop}
            className="shrink-0"
          >
            {starting ? <Spinner aria-hidden /> : <CheckIcon />}
          </Button>
        </ShortcutTooltip>
      ) : null}
    </VoiceInputPill>
  );
}
