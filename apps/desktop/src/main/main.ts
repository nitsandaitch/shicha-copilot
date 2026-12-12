import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  Tray
} from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND_CONFIG } from '@shicha/shared';
import {
  isNativeAddonLoaded,
  MockAudioCapture,
  NativeAudioCapture
} from '@shicha/native-audio';
import {
  DesktopLiveGatewayBridge,
  fetchDevGatewayToken,
  type LiveGatewayPort
} from './gatewayClient.js';
import { GlobalHotkeyManager } from './hotkeyManager.js';
import {
  dispatchScreenShareSelfTest,
  dispatchValidatedIpcCommand,
  IPC_CHANNELS
} from './ipcHandlers.js';
import { OverlayController } from './overlayController.js';
import { EnterprisePolicyService } from './policyLoader.js';
import { DisplayPositionStore } from './positionStore.js';
import { ResourceBudgetMonitor } from './resourceMonitor.js';
import { detectOsBuildOrMajor } from './screenShareGuard.js';
import {
  buildTrayMenuTemplate,
  createTrayIconRgbaBitmap,
  deriveTrayVisualStatus
} from './trayController.js';
import {
  buildOverlayBrowserWindowConfig,
  CONTENT_SECURITY_POLICY
} from './windowConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// מניעת קריסת EIO/EPIPE ב-macOS/Linux כאשר החלון ממשיך לרוץ ב-Tray אחרי סגירת הטרמינל
for (const stream of [process.stdout, process.stderr]) {
  stream?.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EIO' || err.code === 'EPIPE') {
      return;
    }
  });
}

let mainWindow: BrowserWindow | null = null;
let controlCenterWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let controller: OverlayController | null = null;
let hotkeyManager: GlobalHotkeyManager | null = null;
let policyService: EnterprisePolicyService | null = null;
const resourceMonitor = new ResourceBudgetMonitor();
let tickInterval: NodeJS.Timeout | null = null;
let isQuittingCompletely = false;

function getDashboardUrl(): string {
  return process.env['SHICHA_DASHBOARD_URL'] ?? 'http://127.0.0.1:3000';
}

function openControlCenterWindow(): void {
  if (controlCenterWindow && !controlCenterWindow.isDestroyed()) {
    controlCenterWindow.show();
    controlCenterWindow.focus();
    return;
  }

  controlCenterWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    title: `${BRAND_CONFIG.productNameHe} — מרכז בקרה ומאגר ידע`,
    backgroundColor: '#f8fafc',
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  controlCenterWindow.on('close', (event) => {
    if (!isQuittingCompletely) {
      event.preventDefault();
      controlCenterWindow?.hide();
    }
  });

  controlCenterWindow.webContents.on('context-menu', (_event, params) => {
    if (params.isEditable || params.selectionText) {
      const ctxMenu = Menu.buildFromTemplate([
        { role: 'cut', label: 'גזור', enabled: params.editFlags.canCut },
        { role: 'copy', label: 'העתק', enabled: params.editFlags.canCopy },
        { role: 'paste', label: 'הדבק', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', label: 'בחר הכל' }
      ]);
      ctxMenu.popup({ window: controlCenterWindow ?? undefined });
    }
  });

  void controlCenterWindow.loadURL(getDashboardUrl());
}

function refreshTray(ctrl: OverlayController): void {
  if (!tray) {
    return;
  }
  const snap = ctrl.getSnapshot();
  const visualStatus = deriveTrayVisualStatus(snap);
  const bitmap = createTrayIconRgbaBitmap(visualStatus, 16);
  const icon = nativeImage.createFromBitmap(bitmap, { width: 16, height: 16 });
  tray.setImage(icon);
  tray.setToolTip(`${BRAND_CONFIG.productNameHe} — ${BRAND_CONFIG.taglineHe}`);

  const template = buildTrayMenuTemplate(snap, {
    onToggleVisibility: () => ctrl.toggleVisibilityFromHotkeyOrTray(),
    onToggleRecording: () => ctrl.toggleRecordingFromHotkeyOrTray(),
    onToggleGhost: () => ctrl.toggleGhostMode(),
    onOpenControlCenter: () => openControlCenterWindow(),
    onOpenSettings: () => ctrl.transitionTo('S4_LIVE_EXPANDED'),
    onSnoozeOneHour: () => {
      void ctrl.handleCommand({ kind: 'session:pause' });
    },
    onHideToTray: () => {
      void ctrl.handleCommand({ kind: 'app:quit-to-tray' });
    },
    onQuitCompletely: () => {
      isQuittingCompletely = true;
      app.quit();
    }
  });

  tray.setContextMenu(Menu.buildFromTemplate(template));
}

async function bootstrapOverlayApp(): Promise<void> {
  const platform =
    process.platform === 'win32' || process.platform === 'darwin'
      ? process.platform
      : 'linux';

  if (platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: 'appMenu' },
        { role: 'editMenu' },
        { role: 'windowMenu' }
      ])
    );
    if (!process.env['SHICHA_DASHBOARD_URL']) {
      // סעיף 4.8: הסתרת אייקון מה-Dock במצב חלון צף בלבד (LSUIElement)
      app.dock?.hide();
    }
  }

  // טעינת מדיניות IT מקומית (Windows Registry / macOS Managed Preferences) לפני פתיחת החלון (AC-24)
  policyService = new EnterprisePolicyService();
  const resolvedPolicy = await policyService.loadAndResolve();
  policyService.startPeriodicRefresh(() => undefined, 15 * 60_000);
  if (resolvedPolicy.policy.proxy) {
    await session.defaultSession.setProxy({ proxyRules: resolvedPolicy.policy.proxy });
  }
  resourceMonitor.sampleCurrentProcess();

  // אכיפת CSP קשיח על תגובות חלון ה-Overlay (כלל 6), בלי לחסום את Next.js ב-Control Center המקומי
  const dashboardOrigin = new URL(getDashboardUrl()).origin;
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.url.startsWith(dashboardOrigin)) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [CONTENT_SECURITY_POLICY]
      }
    });
  });

  if (process.env['SHICHA_DASHBOARD_URL']) {
    openControlCenterWindow();
  }

  const preloadPath = path.resolve(__dirname, '../preload-cjs/preload/preload.js');
  const winConfig = buildOverlayBrowserWindowConfig({
    platform,
    initialState: 'S4_LIVE_EXPANDED',
    preloadPath
  });

  mainWindow = new BrowserWindow(winConfig);
  mainWindow.setTitle(BRAND_CONFIG.productNameHe);

  // חסימת ניווט ופתיחת חלונות חיצוניים מה-Renderer (סעיף 11.1 — הקשחת Electron)
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  // סגירת חלון רגילה מסתירה ל-Tray ולא הורגת את האפליקציה (סעיף 4.2, AC-7)
  mainWindow.on('close', (event) => {
    if (!isQuittingCompletely) {
      event.preventDefault();
      controller?.transitionTo('S0_HIDDEN_TRAY');
    }
  });

  const positionFile = path.join(app.getPath('userData'), 'overlay-positions.json');
  const positionStore = new DisplayPositionStore(positionFile);

  const gatewayWsUrl =
    process.env['SHICHA_GATEWAY_WS_URL'] ?? process.env['GATEWAY_PUBLIC_WS_URL'];
  const gatewayHttpUrl =
    process.env['SHICHA_GATEWAY_HTTP_URL'] ??
    process.env['GATEWAY_PUBLIC_HTTP_URL'] ??
    'http://localhost:4000';

  let liveGateway: LiveGatewayPort | undefined;
  if (gatewayWsUrl) {
    const capture =
      process.env['SHICHA_AUDIO_MOCK'] === '1' || !isNativeAddonLoaded()
        ? new MockAudioCapture()
        : new NativeAudioCapture();
    liveGateway = new DesktopLiveGatewayBridge({
      wsUrl: gatewayWsUrl,
      httpBaseUrl: gatewayHttpUrl,
      capture,
      getToken: async () => {
        const envToken = process.env['SHICHA_GATEWAY_TOKEN'];
        if (envToken) {
          return envToken;
        }
        return fetchDevGatewayToken(gatewayHttpUrl);
      }
    });
  }

  controller = new OverlayController({
    window: mainWindow,
    platform,
    osMajorOrBuild: detectOsBuildOrMajor(platform),
    initialState: 'S4_LIVE_EXPANDED',
    positionStore,
    liveGateway,
    getDisplayForPoint: (pt) => screen.getDisplayNearestPoint(pt),
    enumerateWindowSources: async () => {
      const sources = await desktopCapturer.getSources({ types: ['window'] });
      return sources.map((s) => ({ id: s.id, name: s.name }));
    },
    onQuitCompletely: () => {
      isQuittingCompletely = true;
      app.quit();
    },
    onSnapshotChanged: (snap) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.SNAPSHOT_PUSH, snap);
      }
      if (controller) {
        refreshTray(controller);
      }
    },
    onRequestFocusAskAi: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.FOCUS_ASK_AI);
      }
    }
  });

  // רישום קיצורי מקשים גלובליים לפי קוד מקש פיזי + זיהוי התנגשות (סעיף 4.7, AC-6)
  hotkeyManager = new GlobalHotkeyManager(globalShortcut);
  const hotkeyStatuses = hotkeyManager.registerAll({
    toggleToolbar: () => controller?.toggleVisibilityFromHotkeyOrTray(),
    toggleRecording: () => controller?.toggleRecordingFromHotkeyOrTray(),
    askAi: () => controller?.triggerAskAiFromHotkey(),
    closePanel: () => controller?.transitionTo('S1_COLLAPSED'),
    pinSuggestion: () => {
      void controller?.handleCommand({ kind: 'card:toggle-pin' });
    },
    copyLastSuggestion: () => {
      const text = controller?.getSnapshot().activeCard?.output.text_he;
      if (text) {
        clipboard.writeText(text);
      }
    },
    toggleGhost: () => controller?.toggleGhostMode(),
    panicHideAndPause: () => controller?.triggerPanic()
  });
  controller.setHotkeyStatuses(hotkeyStatuses);

  // יצירת אייקון Tray / Menu Bar
  const initialBitmap = createTrayIconRgbaBitmap('idle', 16);
  tray = new Tray(nativeImage.createFromBitmap(initialBitmap, { width: 16, height: 16 }));
  tray.on('click', () => {
    controller?.toggleVisibilityFromHotkeyOrTray();
  });
  refreshTray(controller);

  // רישום ערוצי IPC מאומתי-Zod
  ipcMain.handle(IPC_CHANNELS.COMMAND, async (_event, payload: unknown) => {
    if (!controller) {
      throw new Error('OverlayController is not initialized');
    }
    return dispatchValidatedIpcCommand(controller, payload);
  });

  ipcMain.handle(IPC_CHANNELS.CHECK_SCREENSHARE, async () => {
    if (!controller) {
      throw new Error('OverlayController is not initialized');
    }
    return dispatchScreenShareSelfTest(controller);
  });

  const rendererDevUrl = process.env['SHICHA_RENDERER_DEV_URL'];
  if (rendererDevUrl) {
    await mainWindow.loadURL(rendererDevUrl);
  } else {
    const htmlPath = path.resolve(__dirname, '../renderer/index.html');
    await mainWindow.loadFile(htmlPath);
  }

  controller.initializeWindow();

  tickInterval = setInterval(() => {
    controller?.tickSecond();
  }, 1000);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    controller?.transitionTo('S4_LIVE_EXPANDED');
  });

  void app.whenReady().then(bootstrapOverlayApp);

  app.on('will-quit', () => {
    if (tickInterval) {
      clearInterval(tickInterval);
    }
    policyService?.stopPeriodicRefresh();
    hotkeyManager?.dispose();
  });
}
