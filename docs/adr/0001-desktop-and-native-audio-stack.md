# ADR 0001: בחירת Electron + TypeScript + React עם מודול שמע נייטיבי ב-Rust (`napi-rs`)

- **סטטוס:** מאושר (Accepted)
- **תאריך:** 2026-12-08
- **הקשר:** סעיף 8 ב-PRD (`docs/PRD.md`) — בחירת תשתית הדסקטופ לחלון הצף (Windows 10/11 + macOS 13+).

## רקע והבעיה
אפליקציית החלון הצף של «שיחה» חייבת לספק:
1. רינדור RTL ועברית זהה לחלוטין בין Windows ל-macOS (ללא קפיצות סימני פיסוק, `backdrop-filter`, שקיפות וכיווניות מעורבת עברית/אנגלית/מספרים).
2. התנהגות חלון מערכת מתקדמת: `always-on-top` מעל חלונות שיחה במסך מלא (borderless), חלון שאינו גונב פוקוס (`WS_EX_NOACTIVATE` / `NSPanel` nonactivating), העברת לחיצות עכבר לחלון שמתחת (`setIgnoreMouseEvents` עם `{ forward: true }`), הסתרה משיתוף מסך (`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` ב-Windows), מגש מערכת (Tray/Menu Bar) וקיצורי מקשים גלובליים.
3. לכידת שמע דו-ערוצית מקומית ללא בוט וללא דרייברים וירטואליים: WASAPI Loopback + Microphone ב-Windows, ו-Core Audio Process Taps (14.4+) / ScreenCaptureKit (13.0–14.3) ב-macOS, כולל ביטול הד (AEC3) ודגימה מחדש ל-16kHz PCM16.
4. פריסה ארגונית במוקדים: NSIS + MSI (GPO/Intune) ב-Windows, DMG + PKG (Jamf/MDM) ב-macOS, ועדכון אוטומטי מבוקר-ערוצים.

## חלופות שנבחנו
1. **Electron + TypeScript + React + Rust Native Addon (`napi-rs`)**
2. **Tauri 2 (WebView2 ב-Windows + WKWebView ב-macOS + Rust Core)**

## החלטה
נבחר **Electron (גרסה יציבה אחרונה) + TypeScript + React** עבור שכבת החלון וה-UI, יחד עם **מודול לכידת אודיו נייטיבי ב-Rust (`packages/native-audio` דרך `napi-rs`)** המשותף ל-Windows ול-macOS.

## נימוקים
1. **עקביות רינדור RTL מוחלטת:** מנוע Chromium יחיד בשתי מערכות ההפעלה מונע פערי תצוגה בין WebView2 ל-WKWebView בחלונות שקופים וטקסט דו-כיווני.
2. **בשלות API לחלונות Overlay:** תמיכה יציבה ב-`setIgnoreMouseEvents(true, { forward: true })`, `setContentProtection(true)`, `showInactive()`, `Tray` ו-`electron-updater`.
3. **ליבת אודיו ב-Rust מבודדת ומוכנה לעתיד:** כתיבת לכידת ה-WASAPI/CoreAudio, ה-AEC וה-resampling ב-Rust מבטיחה ביצועי זמן-אמת עם תקורה אפסית ומאפשרת מעבר עתידי ל-Tauri 2 (במידה ויידרש ב-v2/v3 עבור מחשבי קצה חלשים במיוחד) ללא שכתוב מנוע השמע.
4. **פריסה ארגונית מוכחת:** תמיכה בשלה ביצירת מתקיני NSIS, MSI, DMG ו-PKG חתומים ובאכיפת Electron Fuses להקשחת אבטחה.

## השלכות ומחירים
- **משקל זיכרון והתקנה:** נפח התקנה ~110–150MB וצריכת RAM יעד ≤ 350MB (AC-30). נאכוף מדידת זיכרון אוטומטית ומצב "חסכוני" (ללא אנימציות/שקיפות כבדה) לעמדות מוקד חלשות.
- **אבטחת Electron:** חובה לאכוף `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, CSP מחמיר, אימות Zod לכל הודעת IPC וכיבוי `RunAsNode` ב-Electron Fuses.
