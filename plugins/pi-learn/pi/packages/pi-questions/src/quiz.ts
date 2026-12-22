/**
 * `quiz`: graded multiple choice, and `mode: "review"` for contested gradings.
 *
 * The model supplies each correct answer and its explanation; the widget grades on selection and
 * always offers "I don't know". Before answering, the learner may type their thinking and set a
 * confidence. After the reveal they may add a reason and contest the grading. A contest is settled
 * in review mode: the model shows its revised verdict, and the learner accepts it or pushes back.
 */

import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Editor, Key, matchesKey, type TUI } from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";
import { fromHost, hasList, NO_UI, surface } from "./host.ts";
import { addEditor, addPrefixed, digitIndex, editorKey, editorTheme, oneLine, type Page, Screen, textOrNull } from "./ui.ts";

const PURPOSES = ["probe", "predict", "check"] as const;

export const QuizParams = Type.Object({
	topic: Type.String({ description: "What the quiz probes, e.g. 'vector calculus prerequisites'." }),
	purpose: Type.Optional(
		Type.Union(
			PURPOSES.map((p) => Type.Literal(p)),
			{
				description:
					"probe: find the edge of what the learner holds. predict: ask about a step before teaching it; a guess is the point. check: after teaching, apply the step to a new case. Shown as the card's label; grading is the same.",
			},
		),
	),
	mode: Type.Optional(
		Type.Union([Type.Literal("ask"), Type.Literal("review")], {
			description:
				"ask (default): pose `questions`. review: show your revised verdict on contested answers in `reviews`. Call review again while the learner pushes back.",
		}),
	),
	questions: Type.Optional(
		Type.Array(
			Type.Object({
				id: Type.String({ description: "Unique id, e.g. 'q1'." }),
				prompt: Type.String({ description: "The question. Inline LaTeX ($...$) is allowed; keep it readable in a terminal." }),
				options: Type.Array(Type.String(), {
					minItems: 2,
					maxItems: 5,
					description: "2-5 answer options. Do not add 'I don't know'; the widget adds it.",
				}),
				correctIndex: Type.Integer({ minimum: 0, description: "0-based index of the correct option." }),
				explanation: Type.Optional(Type.String({ description: "1-3 sentences shown after the answer. Always give one." })),
			}),
			{ description: "Required in ask mode. The questions, in order." },
		),
	),
	reviews: Type.Optional(
		Type.Array(
			Type.Object({
				id: Type.String({ description: "The question id from the round that raised the contest." }),
				prompt: Type.String({ description: "The question, repeated so the review stands alone." }),
				chosen: Type.String({ description: "The option the learner chose, as text." }),
				correct: Type.String({ description: "The option the round marked correct, as text." }),
				accepted: Type.Boolean({
					description: "True when the learner's reasoning was right and full marks are restored. False when the verdict stands.",
				}),
				reason: Type.String({ description: "1-3 sentences that answer the learner's reason directly." }),
			}),
			{ description: "Required in review mode. One entry per contested answer." },
		),
	),
});

export type QuizInput = Static<typeof QuizParams>;
export type QuizQuestion = NonNullable<QuizInput["questions"]>[number];
export type QuizReview = NonNullable<QuizInput["reviews"]>[number];
type Purpose = (typeof PURPOSES)[number];

export interface QuizAnswer {
	id: string;
	/** Null for "I don't know". */
	selectedIndex: number | null;
	correct: boolean;
	idk: boolean;
	/** Typed before the reveal, so the answer has not shaped it. */
	thinking: string | null;
	/** 0-100. Null when unset, which is not the same as 50. */
	confidence: number | null;
	/** The learner's reason, typed after the reveal. */
	note: string | null;
	/** The learner disputes the grading; the model settles it in review mode. */
	contested: boolean;
}

export interface QuizResult {
	topic: string;
	answers: QuizAnswer[];
	cancelled: boolean;
}

export interface ReviewOutcome {
	id: string;
	/** The learner accepts the revised verdict. */
	accepted: boolean;
	/** The learner's reply when they push back. */
	note: string | null;
}

export interface ReviewResult {
	topic: string;
	outcomes: ReviewOutcome[];
	cancelled: boolean;
}

export type QuizDetails = QuizResult | ReviewResult;

const IDK = "I don't know";

export function validateQuiz(questions: QuizQuestion[]): void {
	const ids = new Set<string>();
	for (const q of questions) {
		if (ids.has(q.id)) throw new Error(`quiz: duplicate question id "${q.id}"`);
		ids.add(q.id);
		if (q.correctIndex >= q.options.length) {
			throw new Error(`quiz: question "${q.id}" has correctIndex ${q.correctIndex}, out of range for ${q.options.length} options`);
		}
	}
}

export function quizReport(questions: QuizQuestion[], result: QuizResult): string {
	const score = result.answers.filter((a) => a.correct).length;
	const lines = [
		result.cancelled
			? `Quiz stopped early after ${result.answers.length}/${questions.length} question(s).`
			: `Quiz complete: ${score}/${questions.length} correct.`,
	];
	for (const a of result.answers) {
		const q = questions.find((x) => x.id === a.id);
		const picked = a.idk ? IDK : (q?.options[a.selectedIndex ?? -1] ?? "?");
		const verdict = a.correct ? "CORRECT" : a.idk ? "IDK" : `INCORRECT (correct: ${q ? q.options[q.correctIndex] : "?"})`;
		let line = `${a.id}: "${picked}" ${verdict}`;
		if (a.confidence !== null) line += `, confidence ${a.confidence}%`;
		if (a.contested) line += ", CONTESTED";
		if (a.thinking) line += `; thinking: ${oneLine(a.thinking)}`;
		if (a.note) line += `; after reveal: ${oneLine(a.note)}`;
		lines.push(line);
	}
	const contested = result.answers.filter((a) => a.contested);
	if (contested.length > 0) {
		// A contest claims the grading was wrong. Only a second look at the reasoning settles it.
		lines.push(
			`${contested.length} answer(s) contested (${contested.map((a) => a.id).join(", ")}). Weigh the learner's reason against the explanation, then call quiz with mode: "review" and your revised verdict. Restore full marks if the learner was right.`,
		);
	}
	return lines.join("\n");
}

export function reviewReport(reviews: QuizReview[], result: ReviewResult): string {
	const pushed = result.outcomes.filter((o) => !o.accepted);
	const lines = [
		result.cancelled
			? `Review stopped after ${result.outcomes.length}/${reviews.length}.`
			: pushed.length > 0
				? `Review: ${reviews.length - pushed.length}/${reviews.length} accepted, ${pushed.length} pushed back.`
				: `Review: all ${reviews.length} accepted.`,
	];
	for (const o of result.outcomes) {
		const review = reviews.find((r) => r.id === o.id);
		const verdict = o.accepted ? "accepted" : `PUSHED BACK (your verdict: ${review?.accepted ? "learner right" : (review?.correct ?? "?")})`;
		lines.push(`${o.id}: ${verdict}${o.note ? `; reply: ${oneLine(o.note)}` : ""}`);
	}
	if (pushed.length > 0) {
		// A pushback is the learner's next turn, not the end of the exchange.
		lines.push(
			'Still contested: answer the reply in the conversation, and call quiz with mode: "review" again if your verdict changes. Do not move on while a contest is open.',
		);
	}
	return lines.join("\n");
}

/** The quiz widget. Exported for tests; `runQuiz` is the entry point. */
export function quizWidget(topic: string, purpose: Purpose | undefined, questions: QuizQuestion[], signal?: AbortSignal) {
	return (tui: TUI, theme: Theme, _kb: unknown, done: (result: QuizResult) => void) => {
		const screen = new Screen(tui, theme);
		const editor = new Editor(tui, editorTheme(theme));
		const answers: QuizAnswer[] = [];
		let qIndex = 0;
		let optionIndex = 0;
		/** The answer being revealed, or undefined while the question is open. */
		let revealed: QuizAnswer | undefined;
		/** Which text the editor collects: thinking before the reveal, the reason after it. */
		let editing: "thinking" | "note" | null = null;
		let thinking: string | null = null;
		let confidence: number | null = null;
		let settled = false;

		const finish = (cancelled: boolean) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", onAbort);
			done({ topic, answers, cancelled });
		};
		const onAbort = () => finish(true);
		signal?.addEventListener("abort", onAbort, { once: true });

		const choose = () => {
			const q = questions[qIndex];
			const idk = optionIndex === q.options.length;
			revealed = {
				id: q.id,
				selectedIndex: idk ? null : optionIndex,
				correct: !idk && optionIndex === q.correctIndex,
				idk,
				thinking,
				confidence,
				note: null,
				contested: false,
			};
			answers.push(revealed);
			screen.refresh();
		};

		const next = () => {
			editor.setText("");
			editing = null;
			thinking = null;
			confidence = null;
			revealed = undefined;
			if (qIndex === questions.length - 1) return finish(false);
			qIndex++;
			optionIndex = 0;
			screen.win.reset();
			screen.refresh();
		};

		editor.onChange = () => screen.refresh();
		editor.onSubmit = (value) => {
			const text = textOrNull(value);
			if (editing === "thinking") thinking = text;
			else if (revealed) revealed.note = text;
			editor.setText("");
			editing = null;
			screen.refresh();
		};

		function handleInput(data: string) {
			if (settled) return;
			if (editing) {
				editorKey(editor, data, () => {
					editing = null;
				});
				screen.refresh();
				return;
			}
			if (matchesKey(data, Key.escape)) return finish(true);
			if (screen.win.scroll(data)) return screen.repaint();

			if (revealed) {
				if (data === "c") revealed.contested = !revealed.contested;
				else if (data === "n") {
					editing = "note";
					editor.setText(revealed.note ?? "");
				} else if (matchesKey(data, Key.enter) || matchesKey(data, Key.space) || data === " ") return next();
				else return;
				return screen.refresh();
			}

			const count = questions[qIndex].options.length + 1;
			if (data === "t") {
				editing = "thinking";
				editor.setText(thinking ?? "");
			} else if (matchesKey(data, Key.right)) {
				confidence = Math.min(100, (confidence ?? 40) + 10); // The first step from unset lands on 50.
			} else if (matchesKey(data, Key.left)) {
				confidence = Math.max(0, (confidence ?? 60) - 10);
			} else if (matchesKey(data, Key.up)) {
				optionIndex = Math.max(0, optionIndex - 1);
			} else if (matchesKey(data, Key.down)) {
				optionIndex = Math.min(count - 1, optionIndex + 1);
			} else if (matchesKey(data, Key.enter)) {
				return choose();
			} else {
				// A digit answers at once: a quiz measures the first instinct.
				const index = digitIndex(data, count);
				if (index === null) return;
				optionIndex = index;
				return choose();
			}
			screen.refresh();
		}

		function build(w: number): Page {
			const q = questions[qIndex];
			const options = [...q.options, IDK];
			const body: string[] = [];
			addPrefixed(body, w, " ", theme.fg("text", theme.bold(q.prompt)));
			body.push("");

			options.forEach((option, i) => {
				const isIdk = i === q.options.length;
				const focused = i === optionIndex;
				const from = body.length;
				let prefix = "  ";
				let color: Parameters<Theme["fg"]>[0] = isIdk ? "muted" : "text";
				let suffix = "";
				if (revealed) {
					if (i === q.correctIndex) [color, suffix] = ["success", "  ✓"];
					else if (i === revealed.selectedIndex) [color, suffix] = ["error", "  ✗ your answer"];
					else if (revealed.idk && isIdk) [color, suffix] = ["warning", "  your answer"];
					else color = "dim";
				} else if (focused) {
					prefix = theme.fg("accent", "> ");
					color = "accent";
				}
				addPrefixed(body, w, prefix, theme.fg(color, `${i + 1}. ${option}${suffix}`));
				if (focused && !revealed) screen.win.focus(from, body.length - 1);
			});
			body.push("");

			let hint = "";
			if (revealed) {
				// After the reveal the verdict is what the reader looks at.
				const from = body.length;
				const correct = q.options[q.correctIndex];
				addPrefixed(
					body,
					w,
					" ",
					revealed.correct
						? theme.fg("success", "✓ Correct")
						: revealed.idk
							? theme.fg("warning", `The answer: ${correct}`)
							: theme.fg("error", `✗ Incorrect. Correct: ${correct}`),
				);
				if (q.explanation) {
					body.push("");
					addPrefixed(body, w, " ", theme.fg("muted", q.explanation));
				}
				body.push("");
				if (editing === "note") {
					addEditor(body, w, screen.win, editor, theme.fg("dim", "Why you chose it:"));
					hint = "Enter save · Esc cancel";
				} else {
					if (revealed.contested) addPrefixed(body, w, " ", theme.fg("warning", "⚑ You contested this grading"));
					if (revealed.note) addPrefixed(body, w, " ", theme.fg("dim", `your reason: ${oneLine(revealed.note)}`));
					screen.win.focus(from, body.length - 1);
					hint = `Enter/Space next · n add a reason · c ${revealed.contested ? "withdraw contest" : "contest"} · Esc stop`;
				}
			} else if (editing === "thinking") {
				addEditor(body, w, screen.win, editor, theme.fg("dim", "Think out loud:"));
				hint = "Enter save · Esc cancel";
			} else {
				addPrefixed(body, w, " ", theme.fg("muted", confidence === null ? "confidence: not set" : `confidence: ${confidence}%`));
				if (thinking) addPrefixed(body, w, " ", theme.fg("dim", `your thinking: ${oneLine(thinking)}`));
				hint = `↑↓ move · Enter or 1-${options.length} answer · t think · ←→ confidence · Esc stop`;
			}
			const score = answers.filter((a) => a.correct).length;
			const label = purpose ? `${purpose} · ` : "";
			return { title: `${label}${topic} · ${qIndex + 1}/${questions.length} · ${score} correct`, body, hint };
		}

		if (signal?.aborted) onAbort();
		return {
			get focused() {
				return editor.focused;
			},
			set focused(value: boolean) {
				editor.focused = value;
			},
			render: (width: number) => screen.render(width, build),
			invalidate: () => screen.invalidate(),
			handleInput,
			dispose: () => finish(true),
		};
	};
}

/**
 * The review widget: the model's revised verdict on each contested answer. A widget cannot host a
 * model turn, so this carries one turn of the discussion: the learner accepts, or pushes back with
 * a reply and the model calls review again.
 */
export function reviewWidget(topic: string, reviews: QuizReview[], signal?: AbortSignal) {
	return (tui: TUI, theme: Theme, _kb: unknown, done: (result: ReviewResult) => void) => {
		const screen = new Screen(tui, theme);
		const editor = new Editor(tui, editorTheme(theme));
		const outcomes: ReviewOutcome[] = [];
		let index = 0;
		let replying = false;
		let settled = false;

		const finish = (cancelled: boolean) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", onAbort);
			done({ topic, outcomes, cancelled });
		};
		const onAbort = () => finish(true);
		signal?.addEventListener("abort", onAbort, { once: true });

		const record = (accepted: boolean, note: string | null) => {
			outcomes.push({ id: reviews[index].id, accepted, note });
			editor.setText("");
			replying = false;
			if (index === reviews.length - 1) return finish(false);
			index++;
			screen.win.reset();
			screen.refresh();
		};

		editor.onChange = () => screen.refresh();
		editor.onSubmit = (value) => record(false, textOrNull(value));

		function handleInput(data: string) {
			if (settled) return;
			if (replying) {
				editorKey(editor, data, () => {
					replying = false;
				});
				screen.refresh();
				return;
			}
			if (matchesKey(data, Key.escape)) return finish(true);
			if (screen.win.scroll(data)) return screen.repaint();
			if (matchesKey(data, Key.enter) || matchesKey(data, Key.space) || data === " ") return record(true, null);
			if (data === "p") {
				replying = true;
				screen.refresh();
			}
		}

		function build(w: number): Page {
			const review = reviews[index];
			const body: string[] = [];
			addPrefixed(body, w, " ", theme.fg("text", theme.bold(review.prompt)));
			body.push("");
			addPrefixed(body, w, " ", theme.fg("dim", `you: ${review.chosen}`));
			addPrefixed(
				body,
				w,
				" ",
				review.accepted
					? theme.fg("success", "model now: agrees, full marks")
					: theme.fg("warning", `model stands by: ${review.correct}`),
			);
			body.push("");
			addPrefixed(body, w, " ", theme.fg("muted", review.reason));
			body.push("");
			let hint = "Enter accept · p push back · Esc stop";
			if (replying) {
				addEditor(body, w, screen.win, editor, theme.fg("dim", "Your reply:"));
				hint = "Enter send · Esc cancel";
			}
			return { title: `${topic} · review ${index + 1}/${reviews.length}`, body, hint };
		}

		if (signal?.aborted) onAbort();
		return {
			get focused() {
				return editor.focused;
			},
			set focused(value: boolean) {
				editor.focused = value;
			},
			render: (width: number) => screen.render(width, build),
			invalidate: () => screen.invalidate(),
			handleInput,
			dispose: () => finish(true),
		};
	};
}

export type QuizToolResult = { content: { type: "text"; text: string }[]; details: QuizDetails; isError?: boolean };

function failure(text: string, details: QuizDetails): QuizToolResult {
	return { content: [{ type: "text", text }], details, isError: true };
}

export async function runQuiz(params: QuizInput, ctx: ExtensionContext, signal?: AbortSignal): Promise<QuizToolResult> {
	const { topic } = params;
	const where = surface(ctx);

	if (params.mode === "review") {
		const reviews = params.reviews ?? [];
		const empty: ReviewResult = { topic, outcomes: [], cancelled: true };
		if (where === "none") return failure(`${NO_UI} State each revised verdict in plain text.`, empty);
		if (reviews.length === 0) throw new Error('quiz: mode "review" needs at least one entry in reviews');
		let result = empty;
		if (signal?.aborted) result = empty;
		else if (where === "host") {
			const reply = await fromHost(ctx, "quiz-review", { topic, reviews }, signal);
			if (hasList(reply, "outcomes")) result = reply as unknown as ReviewResult;
		} else {
			result = await ctx.ui.custom<ReviewResult>(reviewWidget(topic, reviews, signal), {
				blocked: { kind: "question", message: topic },
			});
		}
		return { content: [{ type: "text", text: reviewReport(reviews, result) }], details: result };
	}

	const questions = params.questions ?? [];
	const empty: QuizResult = { topic, answers: [], cancelled: true };
	if (where === "none") return failure(`${NO_UI} Ask the questions as a numbered list in plain text.`, empty);
	if (questions.length === 0) throw new Error("quiz: ask mode needs at least one question");
	validateQuiz(questions);
	let result = empty;
	if (signal?.aborted) result = empty;
	else if (where === "host") {
		const reply = await fromHost(ctx, "quiz", { topic, purpose: params.purpose, questions }, signal);
		if (hasList(reply, "answers")) result = reply as unknown as QuizResult;
	} else {
		result = await ctx.ui.custom<QuizResult>(quizWidget(topic, params.purpose, questions, signal), {
			blocked: { kind: "question", message: topic },
		});
	}
	return { content: [{ type: "text", text: quizReport(questions, result) }], details: result };
}
