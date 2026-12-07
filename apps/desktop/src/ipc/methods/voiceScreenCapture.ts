import { DesktopVoiceScreenFrameSchema } from "@t3tools/contracts";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const captureVoiceScreenFrame = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.VOICE_CAPTURE_SCREEN_FRAME_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(DesktopVoiceScreenFrameSchema),
  handler: Effect.fn("desktop.ipc.voiceScreenCapture.captureFrame")(function* () {
    return yield* Effect.tryPromise({
      try: async () => {
        const cursorPoint = Electron.screen.getCursorScreenPoint();
        const activeDisplay =
          Electron.screen.getDisplayNearestPoint(cursorPoint) ??
          Electron.screen.getPrimaryDisplay();
        const activeDisplayId = String(activeDisplay.id);
        const sources = await Electron.desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 1280, height: 720 },
          fetchWindowIcons: false,
        });
        const source =
          sources.find((candidate) => candidate.display_id === activeDisplayId) ?? sources[0];
        if (!source) return null;
        const size = source.thumbnail.getSize();
        if (size.width <= 0 || size.height <= 0) return null;
        const jpeg = source.thumbnail.toJPEG(78);
        const bounds = activeDisplay.bounds;
        const cursorX =
          bounds.width > 0
            ? Math.max(0, Math.min(1, (cursorPoint.x - bounds.x) / bounds.width))
            : null;
        const cursorY =
          bounds.height > 0
            ? Math.max(0, Math.min(1, (cursorPoint.y - bounds.y) / bounds.height))
            : null;
        return {
          jpegBase64: jpeg.toString("base64"),
          width: size.width,
          height: size.height,
          cursorX,
          cursorY,
          displayId: source.display_id || activeDisplayId,
        };
      },
      catch: () => null,
    }).pipe(Effect.orElseSucceed(() => null));
  }),
});
