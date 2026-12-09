# «שיחה» (Shicha) — עוזר מכירות AI בזמן אמת בחלון צף (Windows + macOS)

מערכת עזר בזמן אמת לנציגי מכירות ושירות במוקדים בישראל: לכידת שמע מקומית דו-ערוצית ללא בוט בשיחה (מיקרופון = נציג, שמע מערכת = לקוח), תמלול חי בעברית מלאה ו-RTL, כרטיסי הצעה קצרים בחלון צף "תמיד למעלה", מילוי אוטומטי של פלייבוק (BANT), וסיכום/משוב/סנכרון CRM בסיום השיחה.

> השם **«שיחה»** מוגדר כ-placeholder בקובץ `packages/shared/src/brand.config.ts` וניתן להחלפה בנקודה אחת.

## מבנה ה-Monorepo

```text
apps/desktop            # אפליקציית החלון הצף (Electron + React, RTL, Windows-first + macOS)
apps/web                # לוח בקרה ואדמין ארגוני (Next.js, RTL)
packages/native-audio   # מודול לכידת שמע נייטיבי ב-Rust (WASAPI / Core Audio Tap / ScreenCaptureKit)
packages/shared         # טיפוסים, סכמות Zod, סינון PII, i18n, חוזי ספקים ו-Mocks מלאים
services/gateway        # שרת WebSocket בזמן אמת (אימות, ממסר STT, Orchestrator ל-Claude)
services/worker         # מעבד משימות אחרי-שיחה (סיכום, משוב, טיוטות מייל/WhatsApp, סנכרון CRM)
docs/                   # PRD.md, DECISIONS.md, VERIFICATION.md, adr/
```

## דרישות קדם

- **Node.js** 22 ומעלה
- **pnpm** 9 / 12 ומעלה
- **Rust** (stable toolchain דרך `rustup`) לבניית `packages/native-audio`
- **Docker Desktop** (להרצת PostgreSQL 16 + `pgvector` ו-Redis 7 מקומית)

## הוראות התקנה והרצה — Windows 10/11 (PowerShell)

```powershell
# 1. העתקת קובץ סביבה לדוגמה (מצב Mock עובד מיד ללא מפתחות API וללא רשת)
Copy-Item .env.example .env

# 2. התקנת תלויות בכל חבילות ה-Monorepo
pnpm install

# 3. הפעלת מסד הנתונים (Postgres + pgvector) ו-Redis (אופציונלי בשלב 0–2)
docker compose up -d

# 4. הרצת בדיקות איכות, טיפוסים, בדיקות יחידה ו-Rust
pnpm lint
pnpm typecheck
pnpm test
pnpm test:rust

# 5. הפעלת החלון הצף (שלב 1 — Electron + React RTL עם נתוני Mock)
pnpm --filter @shicha/desktop start
```

## הוראות התקנה והרצה — macOS 13+ (Terminal / zsh)

```bash
# 1. העתקת קובץ סביבה לדוגמה
cp .env.example .env

# 2. התקנת תלויות
pnpm install

# 3. הפעלת Postgres + pgvector ו-Redis (אופציונלי בשלב 0–2)
docker compose up -d

# 4. הרצת בדיקות איכות, טיפוסים, בדיקות יחידה ו-Rust
pnpm lint
pnpm typecheck
pnpm test
pnpm test:rust

# 5. הפעלת החלון הצף (שלב 1 — Electron + React RTL עם נתוני Mock)
pnpm --filter @shicha/desktop start
```

## אבחון לכידת שמע (שלב 2 — כלי פיתוח בלבד)

> כתיבת WAV לדיסק חסומה כאשר `NODE_ENV=production` (AC-27). הכלי מיועד לפיתוח בלבד.

```powershell
# Windows (PowerShell) — בונה את מודול ה-Rust (napi-rs) ומריץ בדיקה עצמית של AEC3
pnpm --filter @shicha/native-audio build
pnpm --filter @shicha/native-audio diag:wav            # self-test: הדמיית רמקול + AEC3 → קובצי WAV
pnpm --filter @shicha/native-audio diag:live           # לכידה חיה 5 שניות: mic (אני) + loopback (לקוח)
```

```bash
# macOS 13+ — בהרצה הראשונה תופיע בקשת הרשאת מיקרופון ו-System Audio Recording (14.4+)
# או Screen Recording (13.0–14.3, נדרשת הפעלה מחדש של האפליקציה)
pnpm --filter @shicha/native-audio build
pnpm --filter @shicha/native-audio diag:wav
pnpm --filter @shicha/native-audio diag:live
```

הקבצים נכתבים לתיקייה `shicha-audio-diag` בתיקייה הזמנית של מערכת ההפעלה (או לפי `--out-dir`).

## שרת Gateway ותמלול חי (שלב 3)

```powershell
# Windows (PowerShell) — טרמינל 1: הפעלת ה-Gateway (ברירת מחדל STT_PROVIDER=mock)
pnpm --filter @shicha/gateway build
pnpm --filter @shicha/gateway start

# Windows (PowerShell) — טרמינל 2: הפעלת החלון הצף מחובר ל-Gateway
$env:SHICHA_GATEWAY_WS_URL="ws://127.0.0.1:4000/ws/live"
$env:SHICHA_GATEWAY_HTTP_URL="http://127.0.0.1:4000"
pnpm --filter @shicha/desktop start

# הרצת הערכת AC-11 / AC-12 על סט העברית הקטן
pnpm --filter @shicha/gateway eval:stt
```

```bash
# macOS 13+ (zsh) — טרמינל 1: הפעלת ה-Gateway
pnpm --filter @shicha/gateway build
pnpm --filter @shicha/gateway start

# macOS 13+ (zsh) — טרמינל 2: הפעלת החלון הצף מחובר ל-Gateway
SHICHA_GATEWAY_WS_URL=ws://127.0.0.1:4000/ws/live \
SHICHA_GATEWAY_HTTP_URL=http://127.0.0.1:4000 \
pnpm --filter @shicha/desktop start

# הרצת הערכת AC-11 / AC-12 על סט העברית הקטן
pnpm --filter @shicha/gateway eval:stt

# הרצת Eval Harness של 30 קטעי שיחה בעברית + סימולציית 100 שיחות (שלב 4 — AC-13, AC-15)
pnpm --filter @shicha/gateway eval:suggestions
```

להפעלה מול ספקי אמת, הגדירו ב-`.env` בצד השרת בלבד `STT_PROVIDER=soniox`, `SONIOX_API_KEY=...`, גיבוי `STT_FALLBACK_PROVIDER=deepgram`, `DEEPGRAM_API_KEY=...`, וכן `LLM_PROVIDER=anthropic`, `ANTHROPIC_API_KEY=...`, `LLM_LIVE_MODEL=claude-haiku-4-5`, `LLM_DEEP_MODEL=claude-sonnet-4-5`.

## מאגר ידע ו-RAG היברידי עם בידוד דיירים (שלב 5)

```powershell
# Windows (PowerShell) — הפעלת Postgres + pgvector + RLS (אופציונלי; ברירת מחדל memory-rls-hybrid)
docker compose up -d
$env:KNOWLEDGE_STORE="postgres"
$env:DATABASE_URL="postgresql://shicha_app:shicha_app_local_dev@localhost:5432/shicha"
pnpm --filter @shicha/gateway start
```

```bash
# macOS 13+ (zsh)
docker compose up -d
KNOWLEDGE_STORE=postgres \
DATABASE_URL=postgresql://shicha_app:shicha_app_local_dev@localhost:5432/shicha \
pnpm --filter @shicha/gateway start
```

נתיבי REST מאומתי-JWT (`Authorization: Bearer <jwt>`, דייר נגזר אך ורק מהטוקן): `GET /api/knowledge/docs`, `POST /api/knowledge/upload` (PDF/TXT/MD), `POST /api/knowledge/url`, `DELETE /api/knowledge/docs/:docId`, ו-`POST /api/knowledge/playground` ("בדיקת שאלה").

## פלייבוקים ותוצרי אחרי-שיחה (שלב 6)

- פלייבוקים (BANT, SPICED ופלייבוקים מותאמים פר-ארגון): `GET /api/playbooks`, `POST /api/playbooks`.
- תוצרי Wrap-up (סיכום, key points, משימות עם אחראי/עדיפות, משוב 0–10 ב-5 קטגוריות מותנה ב-≥ 10 קטעים, וטיוטות מייל/WhatsApp ב-3 סגנונות): נוצרים אוטומטית ב-WebSocket (`call.wrapup`) בסיום שיחה וכן דרך `POST /api/calls/:callId/wrapup` ו-`GET /api/calls/:callId/wrapup`.

## דשבורד ארגוני (Next.js 15 RTL) ואינטגרציות CRM/יומן/Webhooks (שלב 7)

```bash
# הפעלת הדשבורד הארגוני בעברית מלאה (RTL) על פורט 3000
pnpm --filter @shicha/web dev
# או בניית ייצור והרצה
pnpm --filter @shicha/web build
pnpm --filter @shicha/web start
```

- **8 מסכי דשבורד RTL (`apps/web`):** שיחות (חיפוש, פירוט, סנכרון CRM, ייצוא DSAR ומחיקה מיידית), מאגר ידע (`RagPlayground`), שליפים (`Cues`), פלייבוקים, אנליטיקה, צוות ו-RBAC, אינטגרציות ו-Webhooks, ופרטיות + Audit Log.
- **נתיבי API ארגוניים (`services/gateway`):** `GET /api/v1/conversations`, `GET /api/v1/conversations/:callId`, `DELETE /api/calls/:callId` (AC-28), `POST /api/calls/:callId/export` (DSAR), `POST /api/calls/:callId/sync` (HubSpot `2026-09` / Monday `2026-10` / Webhook / Mock — AC-21), `/api/cues`, `/api/users` (RBAC), `/api/privacy`, `/api/audit-logs` (AC-29), `/api/analytics/summary`, `/api/webhooks`, ו-`GET /api/calendar/upcoming` (Google Calendar v3 / Mock).

## אריזה, חתימה ופריסה ארגונית (שלב 8)

- תצורת `electron-builder`: `apps/desktop/electron-builder.yml` (Windows NSIS + WiX MSI עם `AUTOUPDATE=0` ו-`msi-policy.wxi`, macOS Universal DMG + PKG + ZIP עם Hardened Runtime ו-`notarize.mjs`).
- תבניות מדיניות IT: `apps/desktop/build/policies/shicha.admx` / `.adml` (Windows GPO/Intune) ו-`co.shicha.copilot.mobileconfig` (macOS MDM), עם אכיפת עדיפות `Local IT > Signed Remote Org > User > Default`.
- צינור חתימה ב-CI ללא סודות בקוד: `.github/workflows/release.yml`.
- מדריך פריסה שקטה, Allow-list (TCP 443 בלבד) ופרוקסי לצוותי IT: `docs/IT-DEPLOYMENT.md`.

## הקשחה, סקירת אבטחה ודו״חות סיכום (שלב 9)

- **Electron Fuses:** `apps/desktop/build/apply-fuses.mjs` (`RunAsNode=false`, `NODE_OPTIONS=false`, `ASAR Integrity=true`, מופעל אוטומטית ב-`afterPack`).
- **סריקת תלויות:** `pnpm audit --audit-level=critical` פעיל ב-CI (צומצם מ-94 פגיעויות ל-1 בלבד, 0 Critical).
- **דו״חות מסכמים:** `docs/SECURITY-REVIEW.md` (סקירת סעיף 11 ובדיקות חדירות פנימיות), `docs/COMPATIBILITY-MATRIX.md` (תאימות ושיתוף מסך לפי סעיף 9.4), ו-`docs/AC-COVERAGE-REPORT.md` (כיסוי מלא `AC-1`…`AC-30`).

## עקרונות אבטחה ופרטיות (תיקון 13)

- **אפס מפתחות בלקוח:** אפליקציית הדסקטופ לעולם אינה מחזיקה מפתחות STT/LLM/CRM — כל התקשורת עוברת דרך `services/gateway`.
- **אפס אחסון אודיו:** השמע מוזרם לזיכרון לתמלול בלבד ואינו נשמר לדיסק בלקוח או בשרת.
- **שקיפות בשיתוף מסך:** ב-Windows 10 (2004+)/11 מופעל `WDA_EXCLUDEFROMCAPTURE` להסתרה מלאה; ב-macOS 15+ מוצגת שקיפות כנה ("מאמץ מיטבי" עקב מגבלות `ScreenCaptureKit`).
