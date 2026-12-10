import React, { useState } from 'react';
import type { ActiveCardSnapshot } from '../../shared-types.js';
import { getOverlayBridge } from '../bridge.js';

interface Props {
  readonly card: ActiveCardSnapshot;
  /** משפט הלקוח האחרון שהפעיל את הכרטיס (להקשר מיידי ונקי) */
  readonly customerContextHe?: string;
}

export function SuggestionCardView({ card, customerContextHe }: Props): React.JSX.Element {
  const bridge = getOverlayBridge();
  const [copied, setCopied] = useState(false);

  const toneClass = card.output.ungrounded_warning
    ? 'suggestion-card suggestion-card--warning'
    : card.output.type === 'listen_more'
      ? 'suggestion-card suggestion-card--danger'
      : 'suggestion-card';

  const sourceLabel = card.output.ungrounded_warning
    ? 'לא מופיע בחומר — אמת לפני התחייבות'
    : card.output.sources[0]
      ? `${card.output.sources[0].title}${card.output.sources[0].page ? ` · עמ׳ ${card.output.sources[0].page}` : ''}`
      : 'מסמכי החברה';

  const handleCopy = (): void => {
    void navigator.clipboard?.writeText(card.output.text_he);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleSaveAsCue = (): void => {
    void bridge.sendCommand({
      kind: 'cue:add',
      tag: card.output.title_he.slice(0, 30) || 'מותאם',
      when: card.output.rationale_he || card.output.title_he,
      thenSay: card.output.text_he
    });
  };

  return (
    <article
      className={toneClass}
      data-testid="live-suggestion-card"
      onMouseEnter={() => {
        void bridge.sendCommand({ kind: 'card:hover', frozen: true });
      }}
      onMouseLeave={() => {
        void bridge.sendCommand({ kind: 'card:hover', frozen: false });
      }}
    >
      {/* שורה עליונה: תגית זיהוי + טיימר שקט וכפתור הצמדה */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span className="card-badge">{card.output.title_he}</span>
        <div className="toolbar-group">
          <span className="ltr-num muted-text" style={{ fontSize: 11.5 }}>
            {card.pinned ? '📌' : `${card.remainingSeconds}s`}
          </span>
          <button
            type="button"
            className="btn btn--subtle"
            onClick={() => {
              void bridge.sendCommand({ kind: 'card:toggle-pin' });
            }}
          >
            {card.pinned ? 'מוצמד' : 'הצמד'}
          </button>
        </div>
      </div>

      {/* הקשר קצר של מה שהלקוח אמר */}
      {customerContextHe ? (
        <div className="card-trigger-context">
          לקוח: ״{customerContextHe}״
        </div>
      ) : null}

      {/* התשובה המוכנה — המרכז הוויזואלי הברור ביותר בחלון */}
      <p className="card-quote">{card.output.text_he}</p>

      {/* מקור מאומת ממסמכי החברה */}
      <div className="source-pill">
        <span>מקור:</span>
        <strong>{sourceLabel}</strong>
      </div>

      <div className="progress-track">
        <div
          className="progress-fill"
          style={{ width: `${card.pinned ? 100 : card.remainingSeconds * 10}%` }}
        />
      </div>

      {/* פעולות מינימליות נקיות */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
        <div className="toolbar-group">
          <button type="button" className="btn btn--primary" onClick={handleCopy}>
            {copied ? '✓ הועתק' : 'העתק תשובה'}
          </button>
          <button type="button" className="btn btn--subtle" onClick={handleSaveAsCue}>
            + Cue
          </button>
        </div>
        <div className="toolbar-group">
          <button
            type="button"
            className="btn btn--subtle"
            aria-label="הצעה מועילה"
            onClick={() => {
              void bridge.sendCommand({ kind: 'card:rate', vote: 'up' });
            }}
          >
            {card.userVote === 'up' ? '👍 ✓' : '👍'}
          </button>
          <button
            type="button"
            className="btn btn--subtle"
            aria-label="הצעה לא רלוונטית"
            onClick={() => {
              void bridge.sendCommand({ kind: 'card:rate', vote: 'down' });
            }}
          >
            {card.userVote === 'down' ? '👎 ✓' : '👎'}
          </button>
        </div>
      </div>
    </article>
  );
}
