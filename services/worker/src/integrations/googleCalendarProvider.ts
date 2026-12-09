import type { CalendarEventSummary } from '@shicha/shared';

export interface CalendarProvider {
  readonly name: string;
  listUpcomingEvents(maxResults?: number): Promise<CalendarEventSummary[]>;
}

export interface GoogleCalendarProviderOptions {
  readonly accessToken: string;
  readonly calendarId?: string;
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

interface GoogleCalendarApiItem {
  readonly id?: string;
  readonly summary?: string;
  readonly hangoutLink?: string;
  readonly location?: string;
  readonly start?: { readonly dateTime?: string; readonly date?: string };
  readonly end?: { readonly dateTime?: string; readonly date?: string };
  readonly attendees?: {
    readonly email?: string;
    readonly displayName?: string;
  }[];
}

function inferAccountNameFromEvent(
  title: string,
  attendees: readonly { readonly email: string; readonly displayName?: string }[]
): string | undefined {
  const genericDomains = new Set([
    'gmail.com',
    'outlook.com',
    'yahoo.com',
    'walla.co.il',
    'shicha.co.il'
  ]);
  for (const att of attendees) {
    const domain = att.email.split('@')[1]?.toLowerCase();
    if (domain && !genericDomains.has(domain)) {
      const company = domain.split('.')[0];
      if (company && company.length >= 2) {
        return company.charAt(0).toUpperCase() + company.slice(1);
      }
    }
  }
  const dashSplit = title.split(/[–—\-:|]/).map((s) => s.trim());
  if (dashSplit.length >= 2 && dashSplit[1]) {
    return dashSplit[1];
  }
  return undefined;
}

/**
 * ספק Google Calendar API v3 (קריאה בלבד):
 * שולף פגישות קרובות ומחלץ קישור פגישה, משתתפים ושם חברה משוער להתאמת איש קשר (סעיף 7.2).
 */
export class GoogleCalendarProvider implements CalendarProvider {
  public readonly name = 'google-calendar';
  private readonly accessToken: string;
  private readonly calendarId: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: GoogleCalendarProviderOptions) {
    this.accessToken = options.accessToken.trim();
    this.calendarId = options.calendarId ?? 'primary';
    this.baseUrl = (options.baseUrl ?? 'https://www.googleapis.com/calendar/v3').replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 8_000;
  }

  public async listUpcomingEvents(maxResults = 10): Promise<CalendarEventSummary[]> {
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      timeMin: new Date().toISOString(),
      maxResults: String(Math.max(1, Math.min(50, maxResults)))
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(
        `${this.baseUrl}/calendars/${encodeURIComponent(this.calendarId)}/events?${params.toString()}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            Accept: 'application/json'
          },
          signal: controller.signal
        }
      );
      if (!res.ok) {
        throw new Error(`שגיאה בשליפת יומן Google Calendar (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { items?: GoogleCalendarApiItem[] };
      const items = data.items ?? [];

      return items
        .filter((i) => i.id && (i.start?.dateTime || i.start?.date))
        .map((i) => {
          const title = i.summary?.trim() || 'פגישה ללא כותרת';
          const attendees = (i.attendees ?? [])
            .filter((a): a is { email: string; displayName?: string } => Boolean(a.email))
            .map((a) => ({ email: a.email, displayName: a.displayName }));
          const startIso = i.start?.dateTime ?? `${i.start?.date}T09:00:00Z`;
          const endIso = i.end?.dateTime ?? `${i.end?.date ?? i.start?.date}T10:00:00Z`;
          const meetingUrl =
            i.hangoutLink ??
            (i.location?.startsWith('http') ? i.location : undefined);

          return {
            id: String(i.id),
            title,
            startIso,
            endIso,
            meetingUrl,
            attendees,
            inferredAccountName: inferAccountNameFromEvent(title, attendees)
          };
        });
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * ספק יומן מדומה לפיתוח ובדיקות ללא Google OAuth (כלל 7).
 */
export class MockCalendarProvider implements CalendarProvider {
  public readonly name = 'mock-calendar';

  public async listUpcomingEvents(maxResults = 10): Promise<CalendarEventSummary[]> {
    const now = Date.now();
    const events: CalendarEventSummary[] = [
      {
        id: 'evt_demo_1',
        title: 'שיחת הדגמה — אלפא טכנולוגיות',
        startIso: new Date(now + 30 * 60_000).toISOString(),
        endIso: new Date(now + 75 * 60_000).toISOString(),
        meetingUrl: 'https://meet.google.com/abc-defg-hij',
        attendees: [
          { email: 'dan@alphatech.co.il', displayName: 'דן כהן (סמנכ״ל מכירות)' }
        ],
        inferredAccountName: 'אלפא טכנולוגיות'
      },
      {
        id: 'evt_demo_2',
        title: 'פגישת תמחור ואבטחת מידע — בנק דיגיטלי',
        startIso: new Date(now + 150 * 60_000).toISOString(),
        endIso: new Date(now + 210 * 60_000).toISOString(),
        meetingUrl: 'https://zoom.us/j/987654321',
        attendees: [
          { email: 'noa@digibank.co.il', displayName: 'נועה לוי (מנהלת אבטחת מידע)' }
        ],
        inferredAccountName: 'בנק דיגיטלי'
      }
    ];
    return events.slice(0, maxResults);
  }
}
