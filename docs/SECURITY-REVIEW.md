# דו״ח סקירת אבטחה ובדיקת חדירות פנימית (`SECURITY-REVIEW.md`)

דו״ח זה מתעד את תוצאות ההקשחה, סריקת התלויות ובדיקת החדירות הפנימית האוטומטית שביצענו בשלב 9 בהתאם ל**סעיף 11 ב-PRD** (בקרות 11.1 ואיומי AI 11.2).

---

## 1. סיכום בקרות אבטחה שמומשו ונבדקו אוטומטית

| תחום (סעיף 11) | בקרה ממומשת | הוכחת בדיקה אוטומטית | סטטוס |
|---|---|---|---|
| **Electron Fuses** | `apps/desktop/build/apply-fuses.mjs` מחובר ב-`afterPack` (לפני `afterSign`): `RunAsNode=false`, `EnableNodeOptionsEnvironmentVariable=false`, `EnableNodeCliInspectArguments=false`, `EnableCookieEncryption=true`, `EnableEmbeddedAsarIntegrityValidation=true`, `OnlyLoadAppFromAsar=true`, `GrantFileProtocolExtraPrivileges=false` | `apps/desktop/src/__tests__/security-hardening.test.ts` | ✔ מאומת |
| **הקשחת BrowserWindow ו-CSP** | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, חסימת `will-navigate` ו-`setWindowOpenHandler`, CSP קשיח ללא `unsafe-eval`, ואימות כל ערוץ IPC ב-Zod | `security-hardening.test.ts`, `ipc-security.test.ts` | ✔ מאומת |
| **אפס מפתחות ספקים בלקוח** | סריקה סטטית אוטומטית על `apps/desktop/src` ו-`apps/web/src` מאמתת 0 אזכורים ל-`ANTHROPIC_API_KEY`, `SONIOX_API_KEY`, `DEEPGRAM_API_KEY`, `HUBSPOT_ACCESS_TOKEN`, `MONDAY_API_TOKEN`, `DATABASE_URL` או מפתחות פרטיים | `apps/desktop/src/__tests__/security-hardening.test.ts` | ✔ מאומת |
| **אימות JWT ודחיית זיופים** | אימות HS256 (`jose`) ב-REST וב-WebSocket; בדיקות חדירות דוחות `alg: "none"`, מפתח שגוי וטוקן פג תוקף ב-`401`; השבתת `/auth/dev-token` ודחיית מפתחות placeholder ב-`NODE_ENV=production` | `services/gateway/src/__tests__/security-hardening.test.ts` | ✔ מאומת |
| **בידוד דיירים (RLS) ומניעת IDOR** | PostgreSQL `ENABLE & FORCE ROW LEVEL SECURITY` + תפקיד `NOBYPASSRLS` (`shicha_app`) + `set_config('app.current_tenant_id', $1, true)` לפי `claims.tid` מה-JWT בלבד; בדיקת IDOR מאמתת שארגון B מקבל `404` ו-0 מקורות מארגון A | `knowledge-rag.test.ts`, `enterprise-dashboard.test.ts`, `security-hardening.test.ts` | ✔ מאומת |
| **RBAC והסלמת הרשאות** | `requireRoles(['admin', 'manager'])` חוסם נציגים (`rep`) ב-`403` מפעולות ניהול משתמשים, שינוי תפקיד, שינוי פרטיות, יצירת Webhooks וצפייה ב-Audit Log | `enterprise-dashboard.test.ts`, `security-hardening.test.ts` | ✔ מאומת |
| **הגנת SSRF** | חסימת `127.0.0.1`, `localhost`, `169.254.169.254`, טווחים פרטיים ופרוטוקול `file://` הן בייבוא URL למאגר הידע והן ב-`WebhookDispatcher` | `knowledge-rag.test.ts`, `integrations.test.ts`, `security-hardening.test.ts` | ✔ מאומת |
| **Prompt Injection והזיות (11.2)** | הפרדת system/data, פלט JSON Schema קשיח ללא כלים (tools=none) בזמן שיחה חיה, `applySuggestionGuardrails` חוסם מונחים אסורים (`הנחה של 50%`, `בחינם לתמיד`) והמצאת מחירים/תנאים (0/6 מלכודות ב-Eval) | `suggestion-orchestrator.test.ts`, `security-hardening.test.ts` | ✔ מאומת |
| **אפס שמירת אודיו ומיסוך PII (AC-27)** | אודיו מוחזק בזיכרון בלבד; כלי WAV לאבחון חסום ב-`NODE_ENV=production`; `redactHebrewPII` ממסך ת״ז, אשראי וטלפון לפני LLM ואחסון | `shared.test.ts`, `gateway-live.test.ts`, `security-hardening.test.ts` | ✔ מאומת |
| **עדכונים חתומים ומדיניות IT** | אכיפת HTTPS, SHA-256, אימות חתימת קוד, Kill-switch, `AUTOUPDATE=0` ב-MSI, וחתימת HMAC-SHA256 על קונפיגורציה מרוחקת | `enterprise-deployment.test.ts` | ✔ מאומת |

---

## 2. תוצאות סריקת תלויות אבטחה (`pnpm audit`)

| מדד | לפני הקשחת שלב 9 | אחרי הקשחת שלב 9 | פעולות תיקון שבוצעו |
|---|---|---|---|
| **סה״כ פגיעויות (Dev + Prod)** | 94 (`4 critical`, `39 high`, `41 moderate`, `10 low`) | **1** (`0 critical`, `1 high`, `0 moderate`, `0 low`) | שדרוג `electron` (`33→42.11.16+`), `vite` (`5→6.4.4+`), `vitest` (`2→4.1.12+`), והוספת `overrides` ב-`pnpm-workspace.yaml` עבור `postcss>=8.5.23`, `tar>=7.5.21`, `esbuild>=0.25.0`, `glob>=14.0.6` |
| **פגיעויות Production (`pnpm audit --prod`)** | 5 (`3 high`, `2 moderate`) | **1** (`0 critical`, `1 high`, `0 moderate`, `0 low`) | צומצם לפגיעות אחת בלבד: `zod < 4.6.6` |
| **שער CI אוטומטי** | לא היה | פעיל ב-`.github/workflows/ci.yml` | `pnpm audit --audit-level=critical` רץ בכל PR/Push |

### פירוט הממצא היחיד הפתוח (`zod < 4.6.6` — High)
- **מהות:** פוטנציאל צריכת זיכרון גבוהה באימות אוספים גדולים במיוחד עם אילוצים ב-Zod v3.
- **מיטיגציה פעילה ב-MVP:** כל בקשות ה-HTTP ב-Fastify מוגבלות בגודל (`bodyLimit`), הודעות WebSocket מוגבלות ל-`maxPayload: 128KB`, וכל מערכי Zod בסכמות מוגבלים במפורש ב-`.max(...)`.
- **תוכנית תיקון:** מעבר ל-Zod v4 (שדרוג Major עם שינויי API) מתוכנן לחלון v1.1 / לפני GA מלא.
- **Rust Crates (`packages/native-audio`):** `cargo-audit` אינו מותקן בתמונת ה-VM; מומלץ להוסיף `rustsec/audit-check` ב-CI לפני GA.

---

## 3. פריטים נדרשים לפני GA (לא ניתנים לביצוע ב-VM מבודד)
1. **בדיקת חדירות חיצונית (External Pen-Test)** ע״י גורם צד שלישי מוסמך (סעיף 11.1).
2. **אחסון טוקנים בתחנת הקצה ב-OS Keychain** (`safeStorage` של Electron מעל Windows DPAPI / macOS Keychain) לאחר שילוב SSO (SAML/OIDC) מלא.
3. **חתימת קוד בפועל** עם תעודת Authenticode בענן/HSM (Windows) ו-Apple Developer ID + Notarization (macOS) ב-GitHub Secrets.
4. **השלמת תאימות משפטית בישראל** (חוות דעת עו״ד לגבי תיקון 13, מינוי DPO, DPA בעברית ואירוח `il-central-1` / `me-west1`).
