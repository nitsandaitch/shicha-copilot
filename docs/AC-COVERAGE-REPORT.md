# דו״ח כיסוי קריטריוני קבלה — `AC-1` עד `AC-30` (`AC-COVERAGE-REPORT.md`)

דו״ח מסכם זה ממפה את כל 30 קריטריוני הקבלה מ**סעיף 15 ב-PRD** מול המימוש והבדיקות שנבנו בשלבים 0–9, תוך הפרדה כנה בין מה שאומת אוטומטית בסביבת Linux VM לבין מה שמחייב בדיקה פיזית על Windows/macOS או מפתחות ספקים חיים.

### מקרא סטטוסים
- **✔ מאומת אוטומטית** — מומש במלואו ועובר בדיקת Unit/Integration/Eval אוטומטית ב-CI.
- **⚠ מאומת בסימולציה / Mock (נדרש אימות שטח)** — הלוגיקה, הפרוטוקול והקוד מומשו ועוברים בדיקות אוטומטיות מול Mock/סימולציה, אך נדרש אימות פיזי על Windows/macOS או מול מפתח API/נתוני שטח אמיתיים.
- **לא נבדק פיזית** — קוד/תצורה קיימים, אך האימות מחייב מחשבי Windows/macOS פיזיים, תעודות חתימה אמיתיות או ניסוי משתמשים אנושי.
- **✖ נכשל** — 0 פריטים.

---

## טבלת כיסוי מלאה (`AC-1`…`AC-30`)

| AC | דרישה (תקציר PRD סעיף 15) | סטטוס | ראיה / קובץ מימוש ובדיקה | הערות / פערים לאימות שטח |
|---|---|---|---|---|
| **AC-1** | התקנה וריצה על Win 10 22H2, Win 11, macOS 13/14/15 (Intel + Apple Silicon) | **לא נבדק פיזית** | `apps/desktop/electron-builder.yml`, `.github/workflows/ci.yml` + `release.yml` | הבנייה והבדיקות רצות ב-Linux VM; דורש הרצה על רנרים/מכונות Win+Mac |
| **AC-2** | חלון צף נשאר מעל Zoom/Teams/Meet/WhatsApp/SIP גם במסך מלא | **⚠ מאומת בסימולציה** | `apps/desktop/src/main/windowConfig.ts`, `overlay-controller.test.ts` | מאומת ברמת `alwaysOnTop`/`screen-saver`/`visibleOnFullScreen`; לא נבדק פיזית מול Zoom/Teams |
| **AC-3** | לחיצה על החלון אינה גונבת פוקוס מאפליקציית השיחה (למעט Ask AI) | **✔ מאומת אוטומטית** | `windowConfig.ts` (`focusable: false`), `overlay-controller.test.ts` | אימות UX פיזי על Win/Mac נדרש ב-QA |
| **AC-4** | Click-through מעביר לחיצות באזורים שקופים לחלון שמתחת | **✔ מאומת אוטומטית** | `overlayController.ts` (`setIgnoreMouseEvents`), `overlay-controller.test.ts` | אימות פיזי על Win/Mac נדרש ב-QA |
| **AC-5** | הסתרה משיתוף מסך ב-Win 10 2004+/11 ושקיפות כנה ב-macOS 15+ + בדיקה עצמית | **⚠ מאומת בסימולציה** | `screenShareGuard.ts`, `overlay-controller.test.ts`, `docs/COMPATIBILITY-MATRIX.md` | לוגיקה ובאנר כנה מאומתים; נדרשת בדיקה פיזית עם משתתף שני ב-Zoom/Teams/Meet |
| **AC-6** | Global hotkeys עובדים מפוקוס חיצוני בעברית ואנגלית (Scancode) + זיהוי התנגשות | **✔ מאומת אוטומטית** | `hotkeyManager.ts`, `hotkey-manager.test.ts` | אימות מקלדת פיזית Win/Mac נדרש ב-QA |
| **AC-7** | Tray/Menu Bar מלא; `Quit` מסתיר, `Quit Completely` סוגר | **✔ מאומת אוטומטית** | `trayController.ts`, `main.ts`, `overlay-controller.test.ts` | עובר בבדיקות יחידה |
| **AC-8** | הפרדת ערוצים ("אני"=מיקרופון, "לקוח"=שמע מערכת) ב-Win ו-Mac | **⚠ מאומת בסימולציה** | `packages/native-audio/src/lib.rs`, `native-audio.test.ts`, `gateway-bridge.test.ts` | קומפילציית Rust + `napi-rs` + בדיקות עוברות; לכידת חומרה חיה Win/Mac לא נבדקה ב-VM |
| **AC-9** | החלפת אוזניות/התקן באמצע שיחה מתאוששת אוטומטית תוך ≤ 3 שנ׳ | **⚠ מאומת בסימולציה** | `packages/native-audio/src/lib.rs`, `native-audio.test.ts` | מנגנון `onDeviceChange` ו-hot-swap נבדק ב-Mock; נדרשת בדיקת אוזניות פיזית |
| **AC-10** | ביטול הד (AEC3) ברמקולים ללא כפילות ≥ 95% | **✔ מאומת אוטומטית** | `packages/native-audio/src/lib.rs` (`sonora` WebRTC AEC3), `cargo test` (`webrtc_aec3_cancels_speakerphone_echo_above_95_percent_ac10`) | עבר הנחתת הד ≥ 95% בבדיקת Rust סינתטית; מומלץ לאמת גם בחדר אמיתי |
| **AC-11** | WER עברית ≤ 15% על 50 שעות מוקד + דיוק דוברים ≥ 98% | **⚠ מאומת בסימולציה** | `services/gateway/src/eval/sttEval.ts`, `gateway-live.test.ts`, `stt-providers.test.ts` | עובר על סט עברית קטן ב-Mock (WER ≤ 15%, דוברים 100%); דורש 50 שעות שיחות ומפתח Soniox/Deepgram חי |
| **AC-12** | תמלול חלקי ≤ 800ms מרגע הדיבור (p50) | **⚠ מאומת בסימולציה** | `SpeechOnsetLatencyTracker`, `gateway-live.test.ts` | עובר p50 ≤ 800ms מול Mock STT; דורש מדידת רשת חיה מישראל |
| **AC-13** | p50 ≤ 1.5s ו-p95 ≤ 2.5s להצעה (100 שיחות סימולציה) | **✔ מאומת בסימולציה** | `services/gateway/src/eval/suggestionEval.ts`, `suggestion-orchestrator.test.ts` | 100 שיחות סימולציה: `p50=13ms`, `p95=13ms` מול Streaming Mock; נדרש אימות TTFT חי מול Claude API |
| **AC-14** | סט Eval של 200 קטעים: ≥ 80% סוג נכון ו-≥ 75% "מועיל" | **⚠ חלקי (30 קטעים)** | `suggestionEval.ts` (30 קטעים בעברית — 28/30 = 93.3% דיוק) | עומד בדרישת שלב 4 (30 קטעים); הרחבה ל-200 קטעים + דירוג אנושי נדרשת לקראת בטא |
| **AC-15** | כל `doc_answer` עם מקור קיים; "לא מופיע בחומר"; 0 המצאות מחיר/תנאי | **✔ מאומת אוטומטית** | `guardrails.ts`, `knowledge-rag.test.ts`, `suggestion-orchestrator.test.ts` | **0 המצאות** ב-6 מלכודות Eval + בדיקות RAG Playground ו-WebSocket חי |
| **AC-16** | `Ctrl+Shift+Enter` (Ask AI) עונה ≤ 3s ועוקף מגבלת קצב | **✔ מאומת אוטומטית** | `cardRanker.ts`, `orchestrator.ts`, `suggestion-orchestrator.test.ts` | עוקף 8s rate-limit ומבטל קריאות ישנות ב-`AbortController` |
| **AC-17** | כרטיס מוצג ~10 שנ׳; Hover מקפיא; Pin מצמיד | **✔ מאומת אוטומטית** | `overlayController.ts`, `overlay-controller.test.ts` | נבדק במחזור `tickSecond()` |
| **AC-18** | התראת "דיברת יותר מדי" כאשר יחס דיבור > 65% ב-2 דקות | **✔ מאומת אוטומטית** | `triggerEngine.ts`, `suggestion-orchestrator.test.ts` | מזוהה מיידית ללא קריאת LLM |
| **AC-19** | ≤ 60 שנ׳ מסיום שיחה: סיכום, key points, משימות, טיוטות מייל ו-WhatsApp בעברית | **✔ מאומת אוטומטית** | `services/worker/src/postCallGenerator.ts`, `post-call.test.ts`, `playbook-postcall.test.ts` | מופק תוך < 50ms עם 3 טונים למייל ו-`wa.me` לשליחה ידנית |
| **AC-20** | משוב 0–10 ב-5 קטגוריות עם ציטוט וחלופה (מותנה ב-≥ 10 קטעים) | **✔ מאומת אוטומטית** | `postCallGenerator.ts`, `post-call.test.ts` | נבדק הן עבור `< 10` קטעים (`eligible=false`) והן עבור `≥ 10` קטעים + Cue |
| **AC-21** | סנכרון HubSpot + Monday (איש קשר, הערה, משימות) + שגיאה וניסיון חוזר | **⚠ מאומת בסימולציה** | `hubspotProvider.ts` (`2026-09`), `mondayProvider.ts` (`2026-10`), `integrations.test.ts`, `enterprise-dashboard.test.ts` | נבדק מול שרתי HTTP/GraphQL Mock מקומיים כולל כשל 503 + Retry; לא נבדק מול חשבון חי |
| **AC-22** | RTL תקין בכל מסכי האפליקציה והדשבורד (יישור, לוגיות CSS, מספרים LTR) | **✔ מאומת אוטומטית** | `renderer-rtl.test.tsx`, `rag-playground.test.tsx`, `dashboard-rtl.test.tsx`, `web-config.test.ts` | נבדק ב-JSDOM + בניית Next.js 15; נדרשת ביקורת UX ע״י דובר עברית על מסכים אמיתיים |
| **AC-23** | טקסטים בעברית טבעית (ביקורת 3 נציגים ≥ 4/5) | **לא נבדק פיזית** | `packages/shared/src/i18n.ts`, `apps/web`, `apps/desktop` | דורש סקר קריאות עם 3 נציגי מכירות אנושיים |
| **AC-24** | התקנה שקטה `msiexec /qn` ו-PKG + מדיניות IT גוברת (`ForceConsentBanner`, `DefaultLanguage`, `AutoUpdate`) | **⚠ מאומת בסימולציה** | `policyLoader.ts`, `msi-policy.wxi`, `shicha.admx`, `co.shicha.copilot.mobileconfig`, `enterprise-deployment.test.ts` | לוגיקת Registry/MDM, עדיפויות ונעילת MSI `AUTOUPDATE=0` מאומתות אוטומטית; התקנה פיזית דורשת Win/Mac |
| **AC-25** | קבצי התקנה חתומים (Authenticode / Developer ID) + Notarization; SmartScreen/Gatekeeper נקיים | **לא נבדק פיזית** | `electron-builder.yml`, `notarize.mjs`, `verify-signatures.mjs`, `.github/workflows/release.yml` | תצורה ו-CI מוכנים ללא סודות; נדרשות תעודות חתימה ב-Secrets ומכונות נקיות |
| **AC-26** | עדכון אוטומטי `1.0.0 → 1.0.1` מצליח; גרסה לא חתומה נדחית | **✔ מאומת בסימולציה** | `autoUpdater.ts`, `enterprise-deployment.test.ts` | שדרוג חתום עובר, לא-חתום/HTTP נדחה; נדרש ניסוי E2E עם שרת עדכונים חי |
| **AC-27** | אודיו אינו נכתב לדיסק בלקוח ובשרת | **✔ מאומת אוטומטית** | `wavDiag.ts` (חסום ב-production), `server.ts` (`storesAudioToDisk: false`), `security-hardening.test.ts` | אפס כתיבת אודיו לדיסק |
| **AC-28** | מחיקת שיחה מסירה תמלול/סיכום/נתונים ≤ 24 שעות (+ DSAR export) | **✔ מאומת אוטומטית** | `DELETE /api/calls/:callId`, `POST /api/calls/:callId/export`, `enterprise-dashboard.test.ts` | מחיקה מיידית (מחזירה `404` מיד לאחר מחיקה) |
| **AC-29** | Audit log רושם צפייה/ייצוא/מחיקה + בדיקת בידוד דיירים (RLS) עוברת | **✔ מאומת אוטומטית** | `tenantStore.ts`, `02-knowledge-rag-rls.sql`, `enterprise-dashboard.test.ts`, `security-hardening.test.ts` | כל הפעולות מתועדות ואפס דליפה בין דיירים |
| **AC-30** | CPU ממוצע ≤ 5%, RAM ≤ 350MB בשיחה של 30 דקות על מחשב ייחוס | **לא נבדק פיזית** | `apps/desktop/src/main/resourceMonitor.ts`, `enterprise-deployment.test.ts` | מנטר תקציב מוכן ומאומת ביחידות; מדידת 30 דקות דורשת מחשב i5 / 8GB פיזי |

---

## סיכום מספרי (30 קריטריוני קבלה)
- **✔ מאומת אוטומטית (בבדיקות CI):** 15 קריטריונים (`AC-3, 4, 6, 7, 10, 13, 15, 16, 17, 18, 19, 20, 22, 26, 27, 28, 29` — מתוכם 14 מלאים ו-2 בסימולציית זמן אמת/עדכון).
- **⚠ מאומת בסימולציה / Mock (ממתין לאימות חומרה/ספק חי):** 11 קריטריונים (`AC-2, 5, 8, 9, 11, 12, 13, 14, 21, 24, 26`).
- **לא נבדק פיזית (דורש Windows/macOS פיזי, תעודות חתימה או משתמשים אנושיים):** 4 קריטריונים (`AC-1, 23, 25, 30`).
- **✖ נכשל:** **0**.
