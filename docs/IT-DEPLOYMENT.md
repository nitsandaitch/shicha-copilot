# מדריך פריסה ארגונית ל-IT — «שיחה» (Shicha Copilot)

מסמך זה מיועד לצוותי IT, אבטחת מידע (InfoSec) ומנהלי MDM/GPO/Intune/Jamf הפורסים את «שיחה» במוקדי מכירות ושירות (Windows 10/11 ו-macOS 13+).

---

## 1. התקנה שקטה (Silent Installation — AC-24)

### Windows — MSI ברמת מכונה (Intune / GPO / SCCM — מומלץ לארגונים)
התקנת MSI מתקינה לכל המשתמשים במחשב (`perMachine`), כותבת אוטומטית `InstallSource=msi` ואוכפת **`AUTOUPDATE=0`** (בהתאם ל-`V-05`, שכן `electron-updater` אינו מעדכן חבילות MSI — העדכון מנוהל דרך Intune/GPO).

```powershell
msiexec /i Shicha-1.0.0-x64.msi /qn /norestart ^
  ORG_ID=acme ^
  ENROLLMENT_TOKEN=your-org-enrollment-token ^
  AUTOUPDATE=0 ^
  DEFAULT_LANG=he ^
  FORCE_CONSENT_BANNER=1 ^
  DATA_REGION=il
```

### Windows — NSIS (התקנה למשתמש יחיד / עדכון אוטומטי פעיל)
```powershell
Shicha-Setup-1.0.0-x64.exe /S
```

### macOS — PKG (Jamf / Intune / Kandji — Universal arm64 + x64)
```bash
sudo installer -pkg Shicha-1.0.0-universal.pkg -target /
```

---

## 2. ניהול מדיניות מרכזית (Local IT Policy גוברת על הכול — AC-24)

סדר העדיפויות הקשיח באפליקציה (ממומש ב-`apps/desktop/src/main/policyLoader.ts`):
1. **מדיניות IT מקומית** (Windows Registry / macOS Managed Preferences) — **גוברת על הכול וננעלת מפני שינוי משתמש**.
2. **קונפיגורציה מרוחקת חתומה** (JSON חתום ב-HMAC-SHA256 מהדשבורד הארגוני, מתרעננת כל 15 דקות).
3. **העדפות משתמש מקומיות**.
4. **ברירות מחדל של המוצר**.

### Windows — מפתח רישום ותבניות ADMX
- נתיב רישום: `HKLM\SOFTWARE\Policies\Shicha\Copilot`
- תבניות GPO / Intune מוכנות לייבוא:
  - `apps/desktop/build/policies/shicha.admx`
  - `apps/desktop/build/policies/shicha.adml`

### macOS — Configuration Profile (MDM)
- Preference Domain: `co.shicha.copilot` (`/Library/Managed Preferences/co.shicha.copilot.plist`)
- פרופיל MDM מוכן לעריכה והפצה:
  - `apps/desktop/build/policies/co.shicha.copilot.mobileconfig`

### טבלת מפתחות מדיניות נתמכים

| מפתח | טיפוס | ערך ברירת מחדל | הסבר |
|---|---|---|---|
| `OrgId` | String | — | מזהה ארגון לרישום Zero-Touch |
| `EnrollmentToken` | String | — | טוקן שיוך ארגוני ראשוני |
| `SsoRequired` | DWORD / Bool | `0` (`false`) | חובת התחברות SSO (SAML/OIDC) |
| `DefaultLanguage` | String | `he` | `he` / `en` / `auto` |
| `ForceConsentBanner` | DWORD / Bool | `1` (`true`) | חיוב הצגת הודעת הסכמה בתחילת שיחה |
| `AllowHideFromScreenShare` | DWORD / Bool | `1` (`true`) | האם למשתמש מותר לכבות הסתרה משיתוף מסך |
| `DataRegion` | String | `il` | אזור עיבוד/שמירה (`il` / `eu` / `us`) |
| `AutoUpdate` | DWORD / Bool | `1` (`0` ב-MSI) | הפעלת/כיבוי עדכון אוטומטי (`AUTOUPDATE=0` נאכף אוטומטית ב-MSI) |
| `UpdateChannel` | String | `stable` | `stable` / `beta` / `internal` |
| `DisableTranscriptStorage` | DWORD / Bool | `0` (`false`) | מצב אפמרלי — ללא שמירת תמלול בשרת |
| `AllowedCaptureApps` | String / Array | `[]` | רשימת אפליקציות מותרות ללכידת שמע (ריק = הכל) |
| `BlockedApps` | String / Array | `[]` | רשימת אפליקציות חסומות ללכידת שמע |
| `Proxy` | String | — | כתובת שרת Proxy / PAC ארגוני |
| `TelemetryLevel` | String | `basic` | `off` / `basic` / `full` (ללא תוכן שיחה בלוגים) |
| `MinRequiredVersion` | String | — | גרסת מינימום חובה (Kill-switch) |

---

## 3. דרישות רשת (Allow-List) ופרוקסי ארגוני

האפליקציה משתמשת בפורט **TCP 443 בלבד** (HTTPS + WSS). אין צורך בפתיחת פורטים נכנסים או UDP.

| דומיין | פרוטוקול ופורט | מטרה | הערות |
|---|---|---|---|
| `gateway.shicha.co.il` | `WSS` (TCP 443) | הזרמת שמע חיה בזמן אמת ותמלול | נדרש WebSocket Pass-through בפרוקסי |
| `api.shicha.co.il` | `HTTPS` (TCP 443) | אימות JWT, מאגר ידע, קונפיגורציה מרוחקת ודשבורד | — |
| `updates.shicha.co.il` | `HTTPS` (TCP 443) | חבילות עדכון אוטומטי (`NSIS`/`ZIP`) | לא נדרש אם `AutoUpdate=0` (פריסת MSI) |

- **TLS Inspection (Zscaler / Netskope / Palo Alto):** האפליקציה אינה מפעילה Certificate Pinning חוסם ומכבדת את מאגר תעודות ה-CA של מערכת ההפעלה (Windows Certificate Store / macOS Keychain). יש לוודא שמדיניות הפרוקסי מאפשרת שדרוג `Upgrade: websocket` ל-`gateway.shicha.co.il`.
- **אפס מפתחות בתחנת הקצה:** אפליקציית הדסקטופ לעולם אינה מתחברת ישירות ל-Soniox / Deepgram / Anthropic / HubSpot / Monday — כל הקריאות לספקים יוצאות מ-`services/gateway` בלבד.

---

## 4. חתימת קוד ואימות (AC-25, AC-26)

- **Windows:** קבצי `.exe`, `.msi`, `shicha_native_audio.node` ו-DLL חתומים ב-Authenticode עם חותמת זמן RFC 3161 (`http://timestamp.digicert.com`). אימות ידני: `signtool verify /pa /v Shicha-1.0.0-x64.msi`.
- **macOS:** חבילות `.dmg`, `.pkg` ו-`.app` חתומות ב-Developer ID Application + Developer ID Installer תחת Hardened Runtime ועוברות Apple Notarization + Stapling. אימות ידני: `spctl -a -vv /Applications/Shicha.app` ו-`pkgutil --check-signature Shicha-1.0.0-universal.pkg`.
- **SHA256SUMS:** כל גרסה מלווה בקובץ `SHA256SUMS.txt`. עדכון אוטומטי דוחה כל חבילה שבה חתימת הקוד או SHA-256 נכשלים (AC-26).

---

## 5. הערת VDI / Citrix / Azure Virtual Desktop (סעיף 9.10)

בתוך סשן VDI וירטואלי (Citrix / AVD), לכידת WASAPI loopback של שמע הצד השני עלולה ללכוד מיקרופון בלבד כאשר האודיו מנותב ל-thin client המקומי. ב-MVP מומלץ להתקין את «שיחה» על **תחנת הקצה הפיזית** שעליה רצה אפליקציית השיחה (Zoom/Teams/סופטפון). תמיכה בלכידת צד-טלפוניה (SIPREC) מתוכננת ל-v2.

---

## 6. הרשאות macOS (TCC)

הרשאות מיקרופון (`NSMicrophoneUsageDescription`) והקלטת שמע מערכת (`NSAudioCaptureUsageDescription` ב-macOS 14.4+ / `Screen Recording` ב-macOS 13–14.3) אינן ניתנות לאישור מראש דרך MDM (מגבלת Apple TCC). ניתן לאפשר למשתמש רגיל (Standard User) לאשר אותן דרך פרופיל PPPC (`AllowStandardUserToSetSystemService`).
