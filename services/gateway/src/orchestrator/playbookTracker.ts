import crypto from 'node:crypto';
import {
  DEFAULT_BANT_PLAYBOOK_TEMPLATE,
  DEFAULT_SPICED_PLAYBOOK_TEMPLATE,
  redactHebrewPII,
  type CreatePlaybookRequest,
  type PlaybookFilledItem,
  type PlaybookTemplate,
  type PlaybookUpdate,
  type SessionPlaybookField,
  type TranscriptEvent
} from '@shicha/shared';

/**
 * מנוע מילוי אוטומטי חי של פלייבוק (BANT + SPICED + פלייבוקים מותאמים) בזמן שיחה (שלב 6):
 * מזהה ראיות מתוך דברי הלקוח (והנציג כשמסכמים), מפעיל סינון PII,
 * ומאחד עדכונים המגיעים מ-Claude או מחוקי החילוץ המיידיים.
 */
export class LivePlaybookTracker {
  private readonly template: PlaybookTemplate;
  private readonly filled = new Map<string, { value: string; evidence: string }>();

  public constructor(template: PlaybookTemplate = DEFAULT_BANT_PLAYBOOK_TEMPLATE) {
    this.template = template;
  }

  public getTemplate(): PlaybookTemplate {
    return this.template;
  }

  public applyExplicitUpdates(updates: readonly PlaybookUpdate[]): PlaybookUpdate[] {
    const applied: PlaybookUpdate[] = [];
    const fieldKeys = new Set(this.template.fields.map((f) => f.key));
    for (const u of updates) {
      if (!fieldKeys.has(u.field)) {
        continue;
      }
      const cleanVal = redactHebrewPII(u.value.trim());
      const cleanEv = redactHebrewPII(u.evidence.trim());
      if (!cleanVal) {
        continue;
      }
      const prev = this.filled.get(u.field);
      if (!prev || prev.value !== cleanVal) {
        this.filled.set(u.field, { value: cleanVal, evidence: cleanEv });
        applied.push({ field: u.field, value: cleanVal, evidence: cleanEv });
      }
    }
    return applied;
  }

  public ingestTurn(event: TranscriptEvent): PlaybookUpdate[] {
    if (!event.isFinal) {
      return [];
    }
    const text = redactHebrewPII(event.text.trim());
    if (text.length < 4) {
      return [];
    }

    const updates: PlaybookUpdate[] = [];

    for (const field of this.template.fields) {
      if (this.filled.has(field.key)) {
        continue;
      }
      const extracted = extractValueForField(field.key, field.keywordsHe, text, event.channel);
      if (extracted) {
        this.filled.set(field.key, { value: extracted, evidence: text.slice(0, 120) });
        updates.push({
          field: field.key,
          value: extracted,
          evidence: text.slice(0, 120)
        });
      }
    }

    return updates;
  }

  public getSessionFields(): SessionPlaybookField[] {
    return this.template.fields.map((f) => {
      const state = this.filled.get(f.key);
      return {
        key: f.key,
        labelHe: f.labelHe,
        filled: Boolean(state),
        value: state?.value ?? '',
        recommendedQuestionHe: f.recommendedQuestionHe
      };
    });
  }

  public getWrapUpSummary(): PlaybookFilledItem[] {
    return this.template.fields.map((f) => {
      const state = this.filled.get(f.key);
      return {
        key: f.key,
        labelHe: f.labelHe,
        filled: Boolean(state),
        value: state?.value ?? '',
        ...(state?.evidence ? { evidence: state.evidence } : {})
      };
    });
  }

  public getCoveragePct(): number {
    if (this.template.fields.length === 0) {
      return 0;
    }
    return Math.round((this.filled.size / this.template.fields.length) * 100);
  }
}

function extractValueForField(
  key: string,
  keywordsHe: readonly string[],
  text: string,
  channel: 'rep' | 'customer'
): string | null {
  // עדיפות גבוהה לראיות מתוך דברי הלקוח (למניעת סימון שווא משאלה שהנציג רק שאל!)
  if (channel === 'rep' && text.includes('?')) {
    return null;
  }

  if (key === 'budget') {
    const money = /(\d[\d,]*\s*(?:ש״ח|ש"ח|אלף|₪|\$|דולר))/.exec(text);
    if (money?.[1]) {
      return money[1].trim();
    }
    if (channel === 'customer' && /(תקציב מאושר|יש תקציב|מסגרת תקציב)/i.test(text)) {
      return 'תקציב מאושר (פרטים בשיחה)';
    }
    return null;
  }

  if (key === 'authority') {
    const role = /(מנכ״ל|סמנכ״ל|רונית|מנהל ה?IT|מחלקת ה?-?IT|אבטחת מידע|מנהל הכספים|CFO|CTO|רכש|שותף)/i.exec(
      text
    );
    if (role?.[1] && channel === 'customer') {
      return `מעורבות ${role[1]}`;
    }
    if (channel === 'customer' && /(אני מחליט|אני המאשר|אני מאשרת)/i.test(text)) {
      return 'מקבל החלטה ישיר';
    }
    return null;
  }

  if (key === 'timing') {
    const timeMatch =
      /(לפני\s+\S+|רבעון\s+Q?[1-4]|Q[1-4]|ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר|בחודש הקרוב|שבוע הבא|השבוע|דחוף)/i.exec(
        text
      );
    if (timeMatch?.[1] && channel === 'customer') {
      return timeMatch[1].trim();
    }
    return null;
  }

  if (key === 'need') {
    if (
      channel === 'customer' &&
      /(צריכים|כואב|בעיה|חוסך|לוקח לנו|סיכום ידני|שיחות|נציגים|זמן חפיפה|קליטת נציגים)/i.test(text)
    ) {
      return text.slice(0, 75);
    }
    return null;
  }

  // פלייבוק מותאם: התאמה לפי מילות מפתח מוגדרות בשדה (`keywordsHe`) בדברי הלקוח
  if (channel === 'customer' && keywordsHe.length > 0) {
    const lower = text.toLowerCase();
    const matched = keywordsHe.find((kw) => lower.includes(kw.toLowerCase()));
    if (matched) {
      return text.slice(0, 75);
    }
  }

  return null;
}

/**
 * מאגר פלייבוקים מבודד-דייר (שלב 6): כולל BANT + SPICED כברירות מחדל + פלייבוקים מותאמים פר-ארגון.
 */
export class TenantPlaybookRegistry {
  private readonly byTenant = new Map<string, PlaybookTemplate[]>();

  public listForTenant(tenantId: string): PlaybookTemplate[] {
    const custom = this.byTenant.get(tenantId) ?? [];
    return [DEFAULT_BANT_PLAYBOOK_TEMPLATE, DEFAULT_SPICED_PLAYBOOK_TEMPLATE, ...custom];
  }

  public createForTenant(tenantId: string, req: CreatePlaybookRequest): PlaybookTemplate {
    const template: PlaybookTemplate = {
      id: `pb_${crypto.randomBytes(5).toString('hex')}`,
      tenantId,
      nameHe: req.nameHe.trim(),
      kind: req.kind,
      fields: req.fields
    };
    const existing = this.byTenant.get(tenantId) ?? [];
    this.byTenant.set(tenantId, [...existing, template]);
    return template;
  }

  public findForTenant(tenantId: string, playbookId: string): PlaybookTemplate | null {
    return this.listForTenant(tenantId).find((p) => p.id === playbookId) ?? null;
  }
}
