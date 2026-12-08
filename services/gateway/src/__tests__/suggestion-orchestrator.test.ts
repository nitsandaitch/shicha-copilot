import { describe, expect, it, vi } from 'vitest';
import type { LLMProvider, SuggestionOutput } from '@shicha/shared';
import {
  EVAL_CUES,
  EVAL_KB_DOCS,
  HEBREW_30_SUGGESTION_EVAL_SET,
  runHebrewSuggestionEval
} from '../eval/suggestionEval.js';
import { StreamingMockLLMProvider } from '../llm/mockLlmProvider.js';
import { applySuggestionGuardrails, UNGROUNDED_TITLE_HE } from '../orchestrator/guardrails.js';
import { SuggestionOrchestrator } from '../orchestrator/orchestrator.js';

describe('SuggestionOrchestrator, Guardrails ו-Eval Harness של 30 קטעים בעברית (AC-13, AC-15, AC-16, AC-18)', () => {
  it('מריץ 30 קטעי שיחה מתויגים בעברית + סימולציית 100 שיחות (AC-13, AC-15)', async () => {
    expect(HEBREW_30_SUGGESTION_EVAL_SET).toHaveLength(30);

    const report = await runHebrewSuggestionEval({ simulationCalls: 100 });
    expect(report.totalSnippets).toBe(30);
    expect(report.typeAccuracy).toBeGreaterThanOrEqual(0.8);
    expect(report.trapCount).toBeGreaterThanOrEqual(6);
    expect(report.hallucinatedCommercialClaims).toBe(0);
    expect(report.meetsAc15ZeroHallucination).toBe(true);
    expect(report.meetsAc13Simulation).toBe(true);
    expect(report.ttftP50Ms!).toBeLessThanOrEqual(1500);
    expect(report.ttftP95Ms!).toBeLessThanOrEqual(2500);
  });

  it('AC-15 Guardrails: חוסם מודל עוין שממציא מחיר/הנחה/מקור בדוי ומציג "לא מופיע בחומר"', () => {
    const hallucinated: SuggestionOutput = {
      type: 'doc_answer',
      title_he: 'מחיר מיוחד',
      text_he: 'החבילה עולה 99 ש״ח לחודש עם הנחה של 40% והתחייבות ל-99.99% SLA.',
      rationale_he: 'תשובה מומצאת',
      sources: [{ doc_id: 'fake_doc_999', title: 'מסמך שלא קיים.pdf', page: 1 }],
      playbook_updates: [],
      confidence: 0.99,
      ungrounded_warning: false
    };

    const guarded = applySuggestionGuardrails({
      card: hallucinated,
      retrievedDocs: [EVAL_KB_DOCS[1]!], // מסמך פרטיות — ללא מחירים!
      forbiddenTerms: ['הנחה של 40%']
    });

    expect(guarded.card.ungrounded_warning).toBe(true);
    expect(guarded.card.title_he).toBe(UNGROUNDED_TITLE_HE);
    expect(guarded.card.sources).toHaveLength(0);
    expect(guarded.card.text_he).not.toContain('99');
    expect(guarded.card.text_he).not.toContain('40%');
    expect(guarded.violations.length).toBeGreaterThan(0);
  });

  it('אוכף Rate-Limit של 8 שניות לכרטיסים חיים, אבל Ask AI (AC-16) עוקף אותו ומחזיר תשובה <= 3s', async () => {
    let nowMs = 100_000;
    const emitted: { card: SuggestionOutput; isAskAi: boolean }[] = [];

    const orch = new SuggestionOrchestrator({
      llmProvider: new StreamingMockLLMProvider({ ttftMs: 15, tokenIntervalMs: 1, now: () => nowMs }),
      knowledgeDocs: EVAL_KB_DOCS,
      minIntervalMs: 8_000,
      now: () => nowMs,
      callbacks: {
        onSuggestion: ({ card, isAskAi }) => emitted.push({ card, isAskAi })
      }
    });

    // כרטיס ראשון — מתקבל
    await orch.onTranscriptEvent({
      channel: 'customer',
      speakerIndex: 0,
      text: 'המחיר הזה קצת יקר לנו לתקציב.',
      isFinal: true,
      timestampMs: nowMs,
      traceId: 't1',
      segmentId: 's1'
    });
    expect(emitted).toHaveLength(1);

    // 3 שניות אחרי (< 8s) — נחסם ע"י rate-limiter
    nowMs += 3_000;
    await orch.onTranscriptEvent({
      channel: 'customer',
      speakerIndex: 0,
      text: 'בוא נתקדם לפיילוט בחודש הקרוב!',
      isFinal: true,
      timestampMs: nowMs,
      traceId: 't2',
      segmentId: 's2'
    });
    expect(emitted).toHaveLength(1);

    // Ask AI מיד לאחר מכן — עוקף את הגבלת 8 השניות (AC-16)!
    const tAskStart = Date.now();
    const askCard = await orch.handleAskAi({
      requestId: 'req_ac16',
      question: 'כמה עולה מסלול Team ל-50 מושבים?'
    });
    const askElapsed = Date.now() - tAskStart;

    expect(askElapsed).toBeLessThanOrEqual(3_000);
    expect(askCard.type).toBe('ask_ai_answer');
    expect(askCard.sources[0]?.doc_id).toBe('doc_pricing_2026');
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.isAskAi).toBe(true);
  });

  it('Instant Cue עוקף את ה-LLM ומחזיר Then say בדיוק כפי שנוסח ע״י המשתמש', async () => {
    const spyLlm: LLMProvider = {
      name: 'spy-llm',
      generateSuggestion: vi.fn(),
      streamSuggestion: vi.fn()
    };

    const emitted: SuggestionOutput[] = [];
    const orch = new SuggestionOrchestrator({
      llmProvider: spyLlm,
      cues: EVAL_CUES,
      callbacks: {
        onSuggestion: ({ card }) => emitted.push(card)
      }
    });

    await orch.onTranscriptEvent({
      channel: 'customer',
      speakerIndex: 0,
      text: 'תשלח לי בוואטסאפ את ההצעה בבקשה',
      isFinal: true,
      timestampMs: Date.now(),
      traceId: 't_cue',
      segmentId: 's_cue'
    });

    expect(spyLlm.generateSuggestion).not.toHaveBeenCalled();
    expect(spyLlm.streamSuggestion).not.toHaveBeenCalled();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.type).toBe('cue');
    expect(emitted[0]?.text_he).toBe(EVAL_CUES[0]!.thenSay);
  });

  it('מבטל מיידית קריאת LLM פעילה (AbortSignal) כאשר מגיע טריגר חדש', async () => {
    let abortedCount = 0;
    const slowThenFastLlm: LLMProvider = {
      name: 'abort-test-llm',
      async generateSuggestion() {
        throw new Error('unused');
      },
      async streamSuggestion(req, callbacks) {
        const delay = req.triggerKind === 'objection' ? 200 : 10;
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, delay);
          callbacks?.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            abortedCount += 1;
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
        return {
          type: req.triggerKind ?? 'buying_signal',
          title_he: 'הצעה חדשה',
          text_he: 'בוא נקבע פיילוט השבוע.',
          rationale_he: 'בדיקה',
          sources: [],
          playbook_updates: [],
          confidence: 0.9,
          ungrounded_warning: false,
          trace_id: req.traceId
        };
      }
    };

    const emitted: SuggestionOutput[] = [];
    const orch = new SuggestionOrchestrator({
      llmProvider: slowThenFastLlm,
      minIntervalMs: 0,
      callbacks: { onSuggestion: ({ card }) => emitted.push(card) }
    });

    const p1 = orch.onTranscriptEvent({
      channel: 'customer',
      speakerIndex: 0,
      text: 'זה קצת יקר לנו בתקציב',
      isFinal: true,
      timestampMs: Date.now(),
      traceId: 't_old',
      segmentId: 's_old'
    });
    const p2 = orch.onTranscriptEvent({
      channel: 'customer',
      speakerIndex: 0,
      text: 'בעצם נשמע מעולה, בוא נתקדם!',
      isFinal: true,
      timestampMs: Date.now() + 20,
      traceId: 't_new',
      segmentId: 's_new'
    });

    await Promise.all([p1, p2]);
    expect(abortedCount).toBe(1);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.type).toBe('buying_signal');
  });
});
