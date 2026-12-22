/**
 * `recall`, `spot` and `order`: card tools that only Pi Learn draws.
 *
 * They use the `pi-questions/v1` host exchange of the bundled pi-questions package: an `input`
 * dialog titled `pi-questions/v1 <card>`, the parameters as JSON in the placeholder, and the
 * card's result as JSON in the answer. Outside Pi Learn there is no terminal widget, so each tool
 * tells the model to ask in plain text instead.
 */

import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { type Static, type TSchema, Type } from 'typebox';
import { HOST_PROTOCOL } from '../packages/pi-questions/src/host';

type Card = 'recall' | 'spot' | 'order';
interface CardResult<A> {
  topic: string;
  answers: A[];
  cancelled: boolean;
}

function inLearn(ctx: ExtensionContext): boolean {
  return ctx.mode === 'rpc' && process.env.PI_QUESTIONS_CLIENT === HOST_PROTOCOL;
}

/** Shows one card in Pi Learn. A dismissed card or a malformed answer is a cancelled card. */
async function showCard<A>(
  ctx: ExtensionContext,
  card: Card,
  params: { topic: string },
  signal: AbortSignal | undefined,
): Promise<CardResult<A>> {
  const cancelled: CardResult<A> = { topic: params.topic, answers: [], cancelled: true };
  const raw = await ctx.ui.input(`${HOST_PROTOCOL} ${card}`, JSON.stringify(params), { signal });
  if (raw === undefined) return cancelled;
  try {
    const parsed = JSON.parse(raw) as Partial<CardResult<A>>;
    return Array.isArray(parsed.answers) ? { ...cancelled, ...parsed, topic: params.topic } : cancelled;
  } catch {
    return cancelled;
  }
}

function quote(text: string | null): string {
  return text ? ` "${text.replace(/\s*\n\s*/g, ' / ')}"` : '';
}

/** Registers one card tool: outside Pi Learn it returns an error; in Pi Learn it shows the card. */
function cardTool<P extends TSchema, A>(
  pi: ExtensionAPI,
  spec: {
    name: Card;
    label: string;
    description: string;
    promptSnippet: string;
    parameters: P;
    fallback: string;
    heading: string;
    line: (answer: A) => string;
  },
) {
  pi.registerTool({
    name: spec.name,
    label: spec.label,
    executionMode: 'sequential',
    description: spec.description,
    promptSnippet: spec.promptSnippet,
    parameters: spec.parameters,
    async execute(_id, params, signal, _onUpdate, ctx) {
      const p = params as Static<P> & { topic: string };
      if (!inLearn(ctx)) {
        return {
          content: [{ type: 'text', text: `Pi Learn cards are unavailable here. ${spec.fallback}` }],
          details: { topic: p.topic, answers: [], cancelled: true } as CardResult<A>,
          isError: true,
        };
      }
      const result = await showCard<A>(ctx, spec.name, p, signal);
      const lines = [`${spec.heading} (${p.topic})${result.cancelled ? ', stopped early' : ''}:`];
      for (const answer of result.answers) lines.push(`- ${spec.line(answer)}`);
      return { content: [{ type: 'text', text: lines.join('\n') }], details: result };
    },
  });
}

interface RecallAnswer {
  id: string;
  response: string | null;
  rating: string | null;
  confidence: number | null;
  skipped: boolean;
}

interface SpotAnswer {
  id: string;
  selectedIndex: number | null;
  correct: boolean;
  reasoning: string | null;
}

interface OrderAnswer {
  id: string;
  submittedOrder: string[];
  correct: boolean;
  reasoning: string | null;
}

export default function learnCards(pi: ExtensionAPI): void {
  cardTool<TSchema, RecallAnswer>(pi, {
    name: 'recall',
    label: 'Free recall',
    description:
      'Ask the learner to explain a mechanism or derive a claim from memory, then reveal the reference answer. The learner rates their recall as missed, partial or solid, with a confidence.',
    promptSnippet: 'Free-recall card: explain from memory, then reveal and self-rate',
    parameters: Type.Object({
      topic: Type.String({ description: 'The topic or concept being recalled.' }),
      prompts: Type.Array(
        Type.Object({
          id: Type.String(),
          prompt: Type.String({ description: 'A question that asks the learner to explain from memory.' }),
          reference: Type.String({ description: 'The explanation revealed after the learner answers.' }),
          hint: Type.Optional(Type.String({ description: 'A nudge for a learner who is stuck.' })),
        }),
        { minItems: 1 },
      ),
    }),
    fallback: "Ask the recall prompt in plain text and wait for the learner's explanation.",
    heading: 'Recall',
    line: (a) =>
      `${a.id}: ${a.skipped ? 'skipped' : `self-rated ${a.rating ?? 'unrated'}${a.confidence !== null ? ` (${a.confidence}% confidence)` : ''}${quote(a.response)}`}`,
  });

  cardTool<TSchema, SpotAnswer>(pi, {
    name: 'spot',
    label: 'Spot the flaw',
    description:
      'Show 2-8 lines of code, a proof or an argument where one line has a flaw. The learner picks the line and explains why before the reveal.',
    promptSnippet: 'Find-the-flaw card over numbered lines',
    parameters: Type.Object({
      topic: Type.String(),
      items: Type.Array(
        Type.Object({
          id: Type.String(),
          prompt: Type.String(),
          lines: Type.Array(Type.String(), { minItems: 2, maxItems: 8 }),
          flawIndex: Type.Integer({ minimum: 0, description: '0-based index of the flawed line.' }),
          explanation: Type.String(),
        }),
        { minItems: 1 },
      ),
    }),
    fallback: 'Show the numbered lines in plain text and ask which line has the flaw.',
    heading: 'Spot the flaw',
    line: (a) =>
      `${a.id}: line ${a.selectedIndex !== null ? a.selectedIndex + 1 : 'none'} (${a.correct ? 'correct' : 'wrong'})${quote(a.reasoning)}`,
  });

  cardTool<TSchema, OrderAnswer>(pi, {
    name: 'order',
    label: 'Causal order',
    description:
      'Give 3-6 steps in their causal order. Pi Learn shuffles them, and the learner puts them back in order before the reveal.',
    promptSnippet: 'Arrange steps into causal order',
    parameters: Type.Object({
      topic: Type.String(),
      items: Type.Array(
        Type.Object({
          id: Type.String(),
          prompt: Type.String(),
          steps: Type.Array(Type.String(), { minItems: 3, maxItems: 6, description: 'The steps in the correct causal order.' }),
          explanation: Type.Optional(Type.String()),
        }),
        { minItems: 1 },
      ),
    }),
    fallback: 'Show the steps shuffled in plain text and ask the learner to put them in order.',
    heading: 'Causal order',
    line: (a) =>
      `${a.id}: ${a.correct ? 'exact match' : `submitted ${a.submittedOrder.join(' → ')}`}${quote(a.reasoning)}`,
  });
}
