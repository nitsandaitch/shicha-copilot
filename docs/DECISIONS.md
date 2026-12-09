# יומן החלטות תכנון ומימוש (`DECISIONS.md`)

מסמך זה מתעד החלטות הנדסיות ומוצריות שהתקבלו במהלך הבנייה בהתאם לכלל 1 וכלל 9 בסעיף 17 של ה-PRD.

## שלב 0 — תכנון ושלד

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-001** | שורש המאגר | הקמת מאגר Git ייעודי תחת `/home/antigravity/shicha` במבנה `pnpm` workspaces (`apps/*`, `packages/*`, `services/*`). | הפרדה נקייה מתיקיית הבית של מערכת ההפעלה ומניעת הכללת קובצי סביבה אישיים ב-Git. |
| **D-002** | מיתוג ניתן להחלפה | ריכוז כל נכסי המותג (שם המוצר `שיחה` / `Shicha`, מזהי תהליך, Preference Domain `co.shicha.copilot`, נתיב Registry) בקובץ יחיד `packages/shared/src/brand.config.ts`. | עמידה בכלל 9: אפס העתקת שם/לוגו/קופי ממתחרים ויכולת שינוי שם מסחרי בנקודה אחת לפני GA. |
| **D-003** | ממשקי ספקים ו-Mocks מלאים | הגדרת החוזים `STTProvider`, `LLMProvider`, `CRMProvider` כבר ב-`packages/shared` יחד עם מימושי Mock דטרמיניסטיים בעברית. | עמידה בכלל 7: אפשרות הרצה, פיתוח ובדיקות אוטומטיות מקצה לקצה ללא מפתחות API וללא חיבור רשת. |
| **D-004** | סינון PII משותף בשכבת Shared | מימוש `redactHebrewPII` בחבילה המשותפת (מספרי כרטיס אשראי, ת"ז ישראלית בת 9 ספרות, IBAN וטלפון ישראלי) כדי שירוץ לפני שליחה ל-LLM ולפני שמירת תמלול. | עמידה בסעיפים 6.4.6 ו-10.3 (תיקון 13 לחוק הגנת הפרטיות) ומניעת דליפת PII לספקים חיצוניים. |
| **D-005** | אסטרטגיית קיצורי מקשים בעברית/אנגלית | מיפוי קיצורי המקשים (`Ctrl+Shift+Space/L/Enter/W/P/C/G/X`) לפי קוד מקש פיזי (HID / Scan Code → Virtual Key) ולא לפי תו מוקלד. | מניעת כשל קיצורים כאשר פריסת המקלדת של הנציג ב-Windows או ב-macOS נמצאת על עברית (AC-6). |
| **D-006** | סביבת הרצה בשלב הפיתוח הנוכחי | סביבת ה-VM הנוכחית מריצה Linux (Ubuntu 24.04). כל קוד מערכות ההפעלה נכתב עם הפרדת פלטפורמות (`win32` / `darwin` / fallback) וצינור CI ב-GitHub Actions מוגדר לרוץ על `windows-latest`, `macos-latest` ו-`ubuntu-latest`. | עמידה בכלל 3: שקיפות מלאה — כל בדיקה שלא הורצה פיזית על מכונת Windows/macOS מסומנת במפורש כ-"לא נבדק פיזית על Windows / macOS בסביבת ה-VM הנוכחית". |

## שלב 1 — חלון צף (בלי אודיו)

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-007** | ניהול פוקוס דינמי (Non-activating window + Ask AI input) | החלון הצף נוצר עם `focusable: false` ונפתח עם `showInactive()` כדי שלחיצה על כפתורים/כרטיסים לעולם לא תגנוב פוקוס מהסופטפון או ה-CRM. רק כאשר המשתמש לוחץ על שדה ההקלדה ב-Ask AI (או מפעיל `Ctrl+Shift+Enter`), מופעל `setFocusable(true)` זמנית עד `blur` או סגירת הפאנל, תוך החזרת `setAlwaysOnTop(true, 'screen-saver')`. | עמידה מלאה ב-AC-3 וסעיף 4.3 ללא צורך ב-native C++ window hook בשלב 1. |
| **D-008** | גרירת חלון עם `focusable: false` ו-Click-through | גרירה מבוססת Pointer Events על ידית הסרגל (`window:move-by` מאומת ב-Zod עם הצמדה `Snap` של 16px לקצוות ה-`workArea` ושמירת מיקום לפי `display.id`), במקום `-webkit-app-region: drag` שעלול להפעיל חלון או להיחסם במצב `focusable: false`. | מאפשר גרירה חלקה, Snap לקצה המסך ושמירת מיקום רב-מסכים (DPI שונה) מבלי לגנוב פוקוס (סעיף 4.3). |
| **D-009** | יצירת אייקוני Tray דינמיים בזיכרון | יצירת באפרים של RGBA (`nativeImage.createFromBitmap`) עבור 4 מצבי ה-Tray (אפור/ירוק/צהוב/אדום) ללא תלות בקובצי אייקון בינאריים חיצוניים בשלב הפיתוח. | מונע כשלי טעינת קבצים בין Windows/macOS/Linux ומבטיח חיווי צבע מיידי במגש המערכת (סעיף 4.8, AC-7). |

## שלב 2 — לכידת אודיו נייטיבית

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-010** | WebRTC AEC3 ב-Rust טהור (`sonora`) | שימוש בחבילת `sonora` (`v0.3.0`) למימוש WebRTC AEC3, סינון רעשים (NS), בקרת עוצמה (AGC2) ו-HPF בבלוקים של 10ms המכונסים למסגרות פלט של 20ms (320 דגימות ב-16kHz PCM16 Mono). | מונע כשלי קומפילציה חוצי-פלטפורמות של C++/autotools ב-CI על Windows ו-macOS ומספק ביטול הד אקוסטי אמיתי שעומד ב-AC-10 (≥ 95% הנחתת הד). |
| **D-011** | חסימה קשיחה של כתיבת WAV בייצור | כלי ה-CLI לאבחון (`packages/native-audio/js/cli.ts` ו-`writeDevDiagnosticWav`) בודק את `NODE_ENV` וזורק שגיאה מפורשת אם `NODE_ENV === 'production'`. | עמידה מוחלטת בכלל 6 ו-AC-27 (איסור שמירת אודיו לדיסק בייצור, תוך מתן כלי אבחון WAV במצב dev בלבד). |

## שלב 3 — Gateway ותמלול חי

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-012** | פרוטוקול בינארי דו-ערוצי + שני זרמי STT מקבילים | אפליקציית הדסקטופ מקודדת כל מסגרת שמע (20ms PCM16 16kHz) עם כותרת בינארית של 10 בתים (`[version, channel, captureTsMs]`) ושולחת מעל חיבור WebSocket יחיד מאומת JWT ל-`services/gateway`. ה-Gateway פותח שני זרמי STT נפרדים מול הספק (`rep` ו-`customer`), מסנן PII עברי לפני שידור התמלול, ולעולם אינו כותב אודיו לדיסק. | משיג תיוג דוברים דטרמיניסטי (`אני` / `לקוח`) עם דיוק ערוצים 100% (AC-11), חוסך חצי ממספר חיבורי ה-WS של הלקוח ומאפשר Failover שקוף עם חוצץ שמע של 2 שניות. |
| **D-013** | שפת Deepgram Nova-3 ומדידת חביון (AC-12) | במצב fallback ל-Deepgram Nova-3, מצב `auto` ממופה ל-`language=he` (מכיוון ש-Nova-3 תומך בעברית במצב מונו-לשוני, בעוד Soniox `stt-rt-v6` מטפל ב-code-switching עברית/אנגלית באמצעות `language_hints: ['he', 'en']`). מדידת חביון AC-12 מתבצעת לפי תחילת דיבור (`SpeechOnsetLatencyTracker` מבוסס RMS VAD) ועד הגעת הטקסט החלקי הראשון בשעון ה-Gateway ובשעון הלקוח. | עמידה בתיעוד המאומת של שני הספקים (V-09) ומדידת p50/p95 אמינה ללא תלות בסנכרון שעון בין הלקוח לשרת. |

## שלב 4 — מנוע ההצעות (Claude)

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-014** | סדר שדות בסכמת Claude + חילוץ `text_he` ב-Streaming | בסכמת `output_config.format` של Claude הוגדרו `type`, `title_he`, `text_he` כשדות הראשונים ב-`required`, ומחלץ סטרימינג (`extractPartialSuggestionFromJsonStream`) משדר `suggestion.delta` ברגע שמתקבלים תווים ב-`text_he`, תוך ביטול מיידי (`AbortController`) של קריאה ישנה כשמגיע טריגר חדש. | ממזער TTFT להצגת הצעה חיה (סעיף 7.1 ו-AC-13) ומונע תור הצעות מיושנות (סעיף 6.4.6). |
| **D-015** | Guardrails דטרמיניסטיים למניעת המצאת מחיר/תנאי (AC-15) | שכבת `applySuggestionGuardrails` מאמתת בצד שרת שכל `doc_id` ב-`sources` אכן נשלף ב-`retrievedDocs`, ושכל טענת מחיר/הנחה/אחוזים/SLA מופיעה במפורש במסמך מקור מאומת — אחרת הכרטיס משוכתב מיידית ל-`"לא מופיע בחומר — אמת לפני התחייבות"` עם `ungrounded_warning: true`. | מבטיח 0 המצאות מחיר/תנאי (AC-15) גם אם המודל טועה או נתקל במלכודת. |

## שלב 5 — ידע ו-RAG

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-016** | בידוד דיירים קשיח באמצעות PostgreSQL `FORCE ROW LEVEL SECURITY` + תפקיד `NOBYPASSRLS` | כל שאילתה ב-`PostgresKnowledgeStore` רצה בתוך טרנזקציה שמגדירה `SELECT set_config('app.current_tenant_id', $1, true)` לפי `claims.tid` מה-JWT בלבד, מול תפקיד `shicha_app` (`NOBYPASSRLS`) ומדיניות `FORCE ROW LEVEL SECURITY` עם `NULLIF` (default-deny אם לא הוגדר דייר). `InMemoryRlsKnowledgeStore` מממש אותו חוזה לפיתוח ובדיקות ללא Docker. | מונע דליפת מידע בין ארגונים גם במקרה של באג ב-`WHERE`, ועומד בדרישות הפרדת הדיירים בסעיפים 10–11 ובדיקת בידוד דיירים של שלב 5. |
| **D-017** | חיפוש היברידי עברי (pgvector HNSW + FTS/pg_trgm + Okapi BM25 ב-RRF) ו-`pdfjs-dist` ללא native `canvas` | איחוד תוצאות וקטוריות (`384` ממדים) ולקסיקליות (טוקניזציה עברית עם קילוף תחיליות `ו/ה/ב/ל/מ/כ/ש` ו-char 3-grams) באמצעות Reciprocal Rank Fusion + סף רלוונטיות למניעת false-positive במלכודות AC-15. חילוץ PDF נעשה עם `pdfjs-dist` טהור-JS (עם `canvas: false` ב-`pnpm-workspace.yaml`) וייבוא URL מוגן בחסימת SSRF. | דיוק גבוה בעברית משולבת אנגלית (code-switching), אפס תלויות C++ שבירות ב-PDF, ושמירת מספרי עמודים לציטוט מקור מדויק בכרטיס. |

## שלב 6 — Playbook ואחרי-שיחה (Post-Call)

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-018** | מילוי Playbook דו-שכבתי + תור Wrap-up עם שער ≥ 10 קטעים (AC-19, AC-20) | `LivePlaybookTracker` ממלא אוטומטית שדות BANT ופלייבוקים מותאמים (לפי מילות מפתח וישויות מדברי הלקוח בלבד, ללא מילוי שווא משאלות הנציג) וממזג `playbook_updates` מ-Claude, תוך שידור `playbook.update` חי ל-Overlay. בסיום שיחה `PostCallJobQueue` ב-`@shicha/worker` מפיק תוצר מלא תוך מילישניות, אוכף סף ≥ 10 קטעים למשוב 5 קטגוריות, ומייצר קישורי `wa.me` לשליחה ידנית בלבד. | עמידה מלאה ב-AC-19, AC-20 וסעיף 6.5 (אי-שליחה אוטומטית ב-WhatsApp + "הפוך משוב ל-Cue"). |

## שלב 7 — דשבורד Web ארגוני (Next.js 15 RTL) ואינטגרציות

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-019** | Next.js 15 App Router בעברית מלאה (`dir="rtl"`, `lang="he"`) עם מצב Live ומצב הדגמה מקומי | `apps/web` נבנה כיישום Next.js 15 מלא המכיל את כל 8 מסכי ה-PRD (`שיחות`, `מאגר ידע`, `שליפים`, `פלייבוקים`, `אנליטיקה`, `צוות ו-RBAC`, `אינטגרציות ו-Webhooks`, `פרטיות ו-Audit Log`) באמצעות תכונות CSS לוגיות (`marginInline`, `paddingInline`). הלקוח (`DashboardApiClient`) עובד מול JWT בלבד ללא שמירת מפתחות ספקים בדפדפן, וכולל `createDemoDashboardApi()` להרצה מקומית מיידית. | עמידה ב-AC-22 וכלל 6–7 (אפס מפתחות בצד לקוח + הפעלה מקומית מלאה ללא תלות בספקים חיצוניים). |
| **D-020** | אכיפת RBAC, מחיקת DSAR מיידית, Audit Log בלתי-ניתן-לעריכה ו-Webhooks חתומים ב-HMAC-SHA256 | כל פעולות הניהול (`/api/users`, `PUT /api/privacy`, `/api/audit-logs`, `/api/webhooks`) נאכפות ב-`requireRoles` (`403` עבור `rep`), כל צפייה/ייצוא/מחיקה/סנכרון CRM/שינוי הרשאה נרשמים אוטומטית ל-Audit Log מבודד-דיירים, `DELETE /api/calls/:callId` מוחק מיידית תוצרי אחרי-שיחה והיסטוריית CRM, ו-`WebhookDispatcher` חותם ב-HMAC-SHA256 וחוסם כתובות פנימיות (SSRF) כברירת מחדל. | עמידה מלאה ב-AC-21, AC-28, AC-29 וסעיפים 7.2 ו-10–11. |

## שלב 8 — אריזה, חתימה ופריסה ארגונית

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-021** | הפרדה קשיחה בין NSIS (Auto-update) ל-WiX MSI (`AUTOUPDATE=0`) + ADMX & `.mobileconfig` | קובץ `apps/desktop/electron-builder.yml` בונה Windows NSIS + WiX MSI (`msi-policy.wxi` כותב `InstallSource=msi` ו-`AutoUpdate=0` ל-`HKLM\SOFTWARE\Policies\Shicha\Copilot`) ו-macOS Universal DMG + PKG + ZIP תחת Hardened Runtime (`entitlements.mac.plist`). שכבת `mergeEnterprisePolicy` נועלת `autoUpdate=false` אוטומטית ב-MSI (V-05) ומעניקה עדיפות מוחלטת למדיניות IT מקומית על פני קונפיגורציה מרוחקת חתומה והעדפת משתמש. | עמידה מלאה ב-AC-24, AC-25 וסעיפים 9.6–9.9 ללא כפילות התקנות במוקדים. |
| **D-022** | עדכון אוטומטי מאובטח (HTTPS + SHA-256 + אימות חתימת קוד + פריסה הדרגתית + Kill-switch) | `AutoUpdateController` תומך בערוצי `stable`/`beta`/`internal`, דליי פריסה דטרמיניסטיים (5%→25%→100%) ו-Kill-switch (`minRequiredVersion`), ודוחה כל חבילה שאינה ב-HTTPS או שבה נכשל אימות SHA-256 / חתימת קוד (Authenticode/Developer ID). חתימות ו-Notarization ב-CI (`.github/workflows/release.yml`) צורכות סודות מ-GitHub Secrets בלבד. | עמידה ב-AC-25, AC-26 וכלל 6 (אפס סודות בריפוזיטורי). |

## שלב 9 — הקשחה ובדיקות סיכום

| מזהה | נושא | החלטה | נימוק והתאמה ל-PRD |
|---|---|---|---|
| **D-023** | אכיפת Electron Fuses ב-`afterPack` לפני חתימת הקוד | נוסף `apps/desktop/build/apply-fuses.mjs` המשתמש ב-`@electron/fuses` להשבתת `RunAsNode`, `NODE_OPTIONS`, `CLI Inspect`, ו-`GrantFileProtocolExtraPrivileges`, והפעלת `EnableEmbeddedAsarIntegrityValidation`, `OnlyLoadAppFromAsar` ו-`EnableCookieEncryption` לפני `afterSign`. | עמידה מלאה בדרישות ההקשחה של סעיף 11.1 (מניעת הזרקת קוד לבינארי חתום). |
| **D-024** | הקשחת תלויות (`94 → 1` ב-`pnpm audit`) ומיטיגציית Zod v3 | שודרגו `electron` (`42.11.16+`), `vite` (`6.4.4+`), `vitest` (`4.1.12+`) והוגדרו `overrides` ב-`pnpm-workspace.yaml` (`postcss`, `tar`, `esbuild`, `glob`) + שער `pnpm audit --audit-level=critical` ב-CI. הממצא היחיד שנותר (`zod < 4.6.6` High) מוגן בגבולות `bodyLimit`/`maxPayload`/`.max(...)` ונדחה לשדרוג Major מתוכנן ב-v1.1. | צמצום 99% מהפגיעויות (0 Critical) ללא שבירת חוזי Zod v3 בסוף MVP, בשקיפות מלאה ב-`docs/SECURITY-REVIEW.md`. |



