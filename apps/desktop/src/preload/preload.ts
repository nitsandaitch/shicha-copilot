import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { IpcCommand } from '@shicha/shared';
import type {
  OverlaySnapshot,
  ScreenShareSelfTestResult,
  ShichaOverlayBridge
} from '../shared-types.js';

const CHANNELS = {
  COMMAND: 'shicha:command',
  CHECK_SCREENSHARE: 'shicha:check-screenshare',
  SNAPSHOT_PUSH: 'shicha:snapshot',
  FOCUS_ASK_AI: 'shicha:focus-ask-ai'
} as const;

const bridge: ShichaOverlayBridge = {
  sendCommand(cmd: IpcCommand): Promise<OverlaySnapshot> {
    return ipcRenderer.invoke(CHANNELS.COMMAND, cmd) as Promise<OverlaySnapshot>;
  },
  checkScreenShare(): Promise<ScreenShareSelfTestResult> {
    return ipcRenderer.invoke(
      CHANNELS.CHECK_SCREENSHARE
    ) as Promise<ScreenShareSelfTestResult>;
  },
  onSnapshot(listener: (snapshot: OverlaySnapshot) => void): () => void {
    const wrapped = (_event: IpcRendererEvent, snapshot: OverlaySnapshot): void => {
      listener(snapshot);
    };
    ipcRenderer.on(CHANNELS.SNAPSHOT_PUSH, wrapped);
    return () => {
      ipcRenderer.removeListener(CHANNELS.SNAPSHOT_PUSH, wrapped);
    };
  },
  onFocusAskAiInput(listener: () => void): () => void {
    const wrapped = (): void => {
      listener();
    };
    ipcRenderer.on(CHANNELS.FOCUS_ASK_AI, wrapped);
    return () => {
      ipcRenderer.removeListener(CHANNELS.FOCUS_ASK_AI, wrapped);
    };
  }
};

contextBridge.exposeInMainWorld('shichaOverlay', bridge);
