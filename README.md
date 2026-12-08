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

## עקרונות אבטחה ופרטיות (תיקון 13)

- **אפס מפתחות בלקוח:** אפליקציית הדסקטופ לעולם אינה מחזיקה מפתחות STT/LLM/CRM — כל התקשורת עוברת דרך `services/gateway`.
- **אפס אחסון אודיו:** השמע מוזרם לזיכרון לתמלול בלבד ואינו נשמר לדיסק בלקוח או בשרת.
- **שקיפות בשיתוף מסך:** ב-Windows 10 (2004+)/11 מופעל `WDA_EXCLUDEFROMCAPTURE` להסתרה מלאה; ב-macOS 15+ מוצגת שקיפות כנה ("מאמץ מיטבי" עקב מגבלות `ScreenCaptureKit`).
