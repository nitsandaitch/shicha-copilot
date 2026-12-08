import { IpcCommandSchema } from '@shicha/shared';
import type {
  OverlaySnapshot,
  ScreenShareSelfTestResult
} from '../shared-types.js';
import type { OverlayController } from './overlayController.js';

export const IPC_CHANNELS = {
  COMMAND: 'shicha:command',
  CHECK_SCREENSHARE: 'shicha:check-screenshare',
  SNAPSHOT_PUSH: 'shicha:snapshot',
  FOCUS_ASK_AI: 'shicha:focus-ask-ai'
} as const;

/**
 * אימות קפדני של כל קריאת IPC מה-Renderer בעזרת Zod לפני הפעלה בתהליך ה-Main (כלל 6).
 */
export async function dispatchValidatedIpcCommand(
  controller: OverlayController,
  rawPayload: unknown
): Promise<OverlaySnapshot> {
  const parsed = IpcCommandSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message ?? 'Invalid IPC command payload';
    throw new Error(`IPC validation failed: ${issue}`);
  }
  return controller.handleCommand(parsed.data);
}

export async function dispatchScreenShareSelfTest(
  controller: OverlayController
): Promise<ScreenShareSelfTestResult> {
  return controller.runSelfTest();
}
