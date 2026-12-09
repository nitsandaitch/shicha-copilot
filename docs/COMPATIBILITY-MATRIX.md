# מטריצת תאימות והסתרה משיתוף מסך (`COMPATIBILITY-MATRIX.md`)

מסמך זה מסכם את תמיכת «שיחה» במערכות הפעלה ובאפליקציות פגישה ושיתוף מסך בהתאם ל**סעיף 9.4** ול**כלל 10** (שקיפות כנה — ללא הבטחת יתר מעבר למה שאומת).

> **גילוי נאות סביבתי:** פיתוח ה-MVP בוצע בסביבת Linux VM. לוגיקת הזיהוי, המדיניות, החלון הצף (`windowConfig.ts`, `screenShareGuard.ts`) והקריאות ל-OS APIs נבנו ואומתו אוטומטית ובתיעוד רשמי (`VERIFICATION.md` `V-01`–`V-03`, `V-07`), אך **בדיקה פיזית עם משתתף שני מול Zoom / Teams / Meet / OBS על מחשבי Windows ו-macOS טרם בוצעה** ומסומנת במפורש כ-`לא נבדק פיזית` עד הרצת מעבדת QA.

---

## 1. סטטוס מנוע הסתרה משיתוף מסך לפי מערכת הפעלה

| מערכת הפעלה | מנגנון ממומש | סטטוס מוצג למשתמש ב-UI | התנהגות מתועדת (V-03) | סטטוס אימות |
|---|---|---|---|---|
| **Windows 10 (2004 / Build 19041+)** | `win.setContentProtection(true)` → `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` (`0x11`) | `מוסתר משיתוף מסך: כן` | החלון נראה לנציג ומוסתר מ-Desktop Duplication / Windows Graphics Capture / BitBlt | אומת בתיעוד + Unit Test · **לא נבדק פיזית על Windows** |
| **Windows 11 (22H2 / 23H2 / 24H2)** | `WDA_EXCLUDEFROMCAPTURE` (`0x11`) | `מוסתר משיתוף מסך: כן` | הסתרה מלאה משיתוף מסך מלא ושיתוף חלון | אומת בתיעוד + Unit Test · **לא נבדק פיזית על Windows** |
| **Windows 10 ישן (< Build 19041)** | אזהרה יזומה (`WDA_MONITOR`) | `מוסתר חלקית — עלול להופיע מלבן שחור` | `WDA_MONITOR` מציג ריבוע שחור במקום הסתרה שקופה | אומת ב-`screenShareGuard.ts` |
| **macOS 13 (Ventura) / macOS 14 (Sonoma)** | `win.setContentProtection(true)` (`NSWindow.sharingType = .none`) | `מוסתר משיתוף מסך: מאמץ מיטבי (בדיקה מומלצת)` | עובד מול CoreGraphics Legacy; תלוי-אפליקציה ב-ScreenCaptureKit | אומת בתיעוד + Unit Test · **לא נבדק פיזית על macOS** |
| **macOS 15+ (Sequoia ומעלה)** | `setContentProtection(true)` + באנר שקיפות כנה + כפתור "בדוק אם אני נראה" + Panic Hotkey | `מאמץ מיטבי — ב-macOS 15+ ייתכן שהחלון יהיה גלוי בשיתוף מסך מלא` | `ScreenCaptureKit` מתעלם מ-`NSWindow.sharingType = .none` (Electron #48258) | אומת בתיעוד + Unit Test · **לא נבדק פיזית על macOS** |

---

## 2. מטריצת תאימות מול אפליקציות שיחה ולכידת מסך (למילוי בבדיקת מעבדת QA)

| אפליקציה / כלי לכידה | Win 10 (22H2) | Win 11 | macOS 13 | macOS 14 | macOS 15+ | המלצת הגנה משלימה לנציג |
|---|---|---|---|---|---|---|
| **Zoom Desktop** (שיתוף מסך מלא) | צפוי מוסתר · `לא נבדק פיזית` | צפוי מוסתר · `לא נבדק פיזית` | `לא נבדק פיזית` | `לא נבדק פיזית` | עלול להיראות (SCK) · `לא נבדק פיזית` | שתף חלון ייעודי או הצב במסך משני |
| **Google Meet (Chrome / Edge)** | צפוי מוסתר · `לא נבדק פיזית` | צפוי מוסתר · `לא נבדק פיזית` | `לא נבדק פיזית` | `לא נבדק פיזית` | עלול להיראות (SCK) · `לא נבדק פיזית` | שיתוף לשונית (Tab) בלבד |
| **Microsoft Teams (New / Classic)** | צפוי מוסתר · `לא נבדק פיזית` | צפוי מוסתר · `לא נבדק פיזית` | `לא נבדק פיזית` | `לא נבדק פיזית` | עלול להיראות (SCK) · `לא נבדק פיזית` | שיתוף חלון + Panic Hotkey (`Ctrl+Shift+X`) |
| **Webex** | צפוי מוסתר · `לא נבדק פיזית` | צפוי מוסתר · `לא נבדק פיזית` | `לא נבדק פיזית` | `לא נבדק פיזית` | `לא נבדק פיזית` | שיתוף חלון |
| **OBS Studio** | צפוי מוסתר (WGC) · `לא נבדק פיזית` | צפוי מוסתר (WGC) · `לא נבדק פיזית` | `לא נבדק פיזית` | `לא נבדק פיזית` | עלול להיראות (SCK) · `לא נבדק פיזית` | מצב Ghost / Panic Hotkey |
| **QuickTime / צילום מסך OS** | צפוי מוסתר (`Win+Shift+S`) · `לא נבדק פיזית` | צפוי מוסתר · `לא נבדק פיזית` | `לא נבדק פיזית` | `לא נבדק פיזית` | עלול להיראות · `לא נבדק פיזית` | בדיקה עצמית: כפתור **"בדוק אם אני נראה"** |
| **RDP / Citrix / AVD (VDI)** | משתנה לפי דרייבר · `לא נבדק פיזית` | משתנה · `לא נבדק פיזית` | N/A | N/A | N/A | התקנה על תחנה פיזית (סעיף 9.10) |

---

## 3. מטריצת לכידת אודיו דו-ערוצית (`packages/native-audio`)

| מערכת הפעלה | ערוץ לקוח (`them`) | ערוץ נציג (`me`) | ביטול הד (AEC) | הרשאות מערכת |
|---|---|---|---|---|
| **Windows 10 Build 20348+ / Win 11** | WASAPI Per-Process Loopback (Fallback: Device Loopback) | WASAPI Capture Shared + Device Hot-Swap | WebRTC AEC3 (`sonora` — נבדק ≥ 95% הנחתה) | מיקרופון (`ms-settings:privacy-microphone`) |
| **Windows 10 < Build 20348** | WASAPI Device Loopback | WASAPI Capture Shared | WebRTC AEC3 (`sonora`) | מיקרופון |
| **macOS 14.4+ / 15+** | Core Audio Process Tap (`AudioHardwareCreateProcessTap`) | Core Audio / AVAudioEngine | WebRTC AEC3 (`sonora`) | Microphone + System Audio Recording |
| **macOS 13.0–14.3** | ScreenCaptureKit (`SCStream`, audio-only) | Core Audio / AVAudioEngine | WebRTC AEC3 (`sonora`) | Microphone + Screen Recording (נדרש Restart) |
