-- הפעלת תוספי pgvector ו-pg_trgm לחיפוש היברידי בעברית + UUID
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
