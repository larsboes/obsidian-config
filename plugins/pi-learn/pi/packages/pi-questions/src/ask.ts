/**
 * `ask`: a decision round.
 *
 * Each question carries 2-9 mutually exclusive options, a one-line consequence per option, an
 * optional preview shown for the highlighted option, and the caller's recommendation, marked and
 * focused. The user picks one option and may attach a note, answers in their own words when no
 * option fits, or skips. The result says which decisions overruled the recommendation, so the
 * caller can tell an informed answer from an accepted default.
 */

import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Editor, Key, matchesKey, type TUI } from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";
import { fromHost, NO_UI, surface } from "./host.ts";
import { addEditor, addPrefixed, digitIndex, editorKey, editorTheme, oneLine, type Page, Screen, textOrNull } from "./ui.ts";

export const AskParams = Type.Object({
	topic: Type.String({ description: "Round label, e.g. 'Round 3 — vault structure'." }),
	questions: Type.Array(
		Type.Object({
			id: Type.String({ description: "Short unique id, e.g. 'q1' or 'vault-root'." }),
			title: Type.Optional(Type.String({ description: "Short label for the fork, e.g. 'Data classes'." })),
			prompt: Type.String({ description: "The question, with the evidence that makes it a real fork." }),
			context: Type.Optional(
				Type.String({
					description: "Evidence shown dim above the prompt: what you measured, what disagrees, where it lives.",
				}),
			),
			options: Type.Array(
				Type.Object({
					label: Type.String({ description: "The option, in a few words." }),
					consequence: Type.Optional(
						Type.String({
							description: "What happens if it is chosen, in one line, including the cost. Not a restatement of the label.",
						}),
					),
					preview: Type.Optional(
						Type.String({
							description: "Block shown while this option is highlighted: folder layout, config, data model. Separate lines with \\n.",
						}),
					),
				}),
				{ minItems: 2, maxItems: 9, description: "2-4 mutually exclusive options (at most 9). Put the recommended one first." },
			),
			recommendedIndex: Type.Optional(
				Type.Integer({ minimum: 0, description: "0-based index of the option you recommend. Marked ★ and focused." }),
			),
			allowNote: Type.Optional(Type.Boolean({ description: "Offer a note after the choice. Default true." })),
		}),
		{ minItems: 1, description: "The questions of this round, in order." },
	),
});

export type AskInput = Static<typeof AskParams>;
export type AskQuestion = AskInput["questions"][number];

export interface AskAnswer {
	id: string;
	title?: string;
	/** Null when the question was skipped or answered in free text. */
	selectedIndex: number | null;
	label: string | null;
	/**
	 * The user's own answer when no option fitted. It rejects the option set, so it is neither a
	 * note on a choice nor a skip: the question is answered.
	 */
	freeText: string | null;
	/** The user's note on the chosen option. */
	note: string | null;
	/** Null without a recommendation, or when no option was chosen. */
	followedRecommendation: boolean | null;
	skipped: boolean;
}

/** Text a host client had typed but not submitted when the round ended. Not a decision. */
export interface AskDraft {
	id: string;
	phase: "options" | "note" | "free";
	optionIndex: number;
	text: string;
	freeText?: string;
	note?: string;
}

export interface AskResult {
	topic: string;
	answers: AskAnswer[];
	cancelled: boolean;
	/** Questions without a submitted answer, skipped ones included. */
	unresolvedIds: string[];
	draft?: AskDraft;
}

/** Throws on input the schema cannot rule out. The model sees the message and retries. */
export function validateAsk(questions: AskQuestion[]): void {
	const ids = new Set<string>();
	for (const q of questions) {
		if (ids.has(q.id)) throw new Error(`ask: duplicate question id "${q.id}"`);
		ids.add(q.id);
		if (q.recommendedIndex !== undefined && q.recommendedIndex >= q.options.length) {
			throw new Error(
				`ask: question "${q.id}" recommends option ${q.recommendedIndex}, out of range for ${q.options.length} options`,
			);
		}
	}
}

function chosen(q: AskQuestion, index: number, note: string | null): AskAnswer {
	return {
		id: q.id,
		title: q.title,
		selectedIndex: index,
		label: q.options[index].label,
		freeText: null,
		note,
		followedRecommendation: q.recommendedIndex === undefined ? null : q.recommendedIndex === index,
		skipped: false,
	};
}

function unchosen(q: AskQuestion, freeText: string | null): AskAnswer {
	return {
		id: q.id,
		title: q.title,
		selectedIndex: null,
		label: null,
		freeText,
		note: null,
		followedRecommendation: null,
		skipped: freeText === null,
	};
}

function settle(topic: string, questions: AskQuestion[], answers: AskAnswer[], cancelled: boolean, draft?: AskDraft): AskResult {
	const resolved = new Set(answers.filter((a) => !a.skipped).map((a) => a.id));
	return {
		topic,
		answers,
		cancelled,
		unresolvedIds: questions.filter((q) => !resolved.has(q.id)).map((q) => q.id),
		...(draft ? { draft } : {}),
	};
}

/**
 * Checks a host client's answer against the questions. Any answer that does not match its question
 * (an unknown id, a label that is not the option's, a wrong recommendation flag) rejects the whole
 * reply as a cancelled round, so a broken client cannot invent a decision.
 */
export function parseHostAsk(topic: string, questions: AskQuestion[], reply: unknown): AskResult {
	const cancelled = settle(topic, questions, [], true);
	if (typeof reply !== "object" || reply === null) return cancelled;
	const { answers, cancelled: wasCancelled, draft } = reply as Record<string, unknown>;
	if (!Array.isArray(answers) || typeof wasCancelled !== "boolean") return cancelled;

	const seen = new Set<string>();
	const valid: AskAnswer[] = [];
	for (const raw of answers as unknown[]) {
		if (typeof raw !== "object" || raw === null) return cancelled;
		const a = raw as AskAnswer;
		const q = questions.find((x) => x.id === a.id);
		if (!q || seen.has(a.id)) return cancelled;
		seen.add(a.id);
		if (typeof a.skipped !== "boolean") return cancelled;
		if (a.note !== null && typeof a.note !== "string") return cancelled;
		if (a.freeText !== null && (typeof a.freeText !== "string" || !a.freeText.trim())) return cancelled;
		if (a.skipped || a.freeText !== null) {
			if (a.selectedIndex !== null || a.label !== null || a.followedRecommendation !== null) return cancelled;
			if (a.skipped && (a.freeText !== null || a.note !== null)) return cancelled;
			valid.push(unchosen(q, a.skipped ? null : a.freeText));
			continue;
		}
		const index = a.selectedIndex;
		if (index === null || !Number.isInteger(index) || index < 0 || index >= q.options.length) return cancelled;
		const expected = chosen(q, index, a.note);
		if (a.label !== expected.label || a.followedRecommendation !== expected.followedRecommendation) return cancelled;
		valid.push(expected);
	}

	if (draft === undefined) return settle(topic, questions, valid, wasCancelled);
	const d = draft as AskDraft;
	const q = typeof d === "object" && d !== null ? questions.find((x) => x.id === d.id) : undefined;
	if (!q || !["options", "note", "free"].includes(d.phase) || typeof d.text !== "string") return cancelled;
	if (!Number.isInteger(d.optionIndex) || d.optionIndex < -1 || d.optionIndex >= q.options.length) return cancelled;
	if ((d.freeText !== undefined && typeof d.freeText !== "string") || (d.note !== undefined && typeof d.note !== "string")) {
		return cancelled;
	}
	return settle(topic, questions, valid, wasCancelled, d);
}

/** The text the model reads. */
export function askReport(questions: AskQuestion[], result: AskResult): string {
	const answered = result.answers.filter((a) => !a.skipped);
	const overruled = result.answers.filter((a) => a.followedRecommendation === false).length;
	const freeText = result.answers.filter((a) => a.freeText !== null).length;
	const total = questions.length;
	const lines = [
		result.cancelled
			? `Decision round stopped early: ${answered.length}/${total} answered.`
			: `Decision round complete: ${answered.length}/${total} answered${
					overruled > 0 ? `, ${overruled} overruled your recommendation` : ""
				}${freeText > 0 ? `, ${freeText} answered in free text (no option fitted)` : ""}.`,
	];
	for (const a of result.answers) {
		const q = questions.find((x) => x.id === a.id);
		const tag = q?.title ? ` (${q.title})` : "";
		if (a.skipped) {
			lines.push(`${a.id}${tag}: skipped, still open`);
		} else if (a.freeText !== null) {
			lines.push(`${a.id}${tag}: NONE OF THE OPTIONS. The answer is: ${a.freeText}`);
			lines.push("    The user rejected the option set. If you ask again, offer different options.");
		} else {
			let line = `${a.id}${tag}: ${a.label}`;
			if (a.followedRecommendation === false && q?.recommendedIndex !== undefined) {
				line += ` (overruled your recommendation: ${q.options[q.recommendedIndex].label})`;
			}
			lines.push(line);
			if (a.note) lines.push(`    note: ${oneLine(a.note)}`);
		}
	}
	if (result.unresolvedIds.length > 0) {
		lines.push(`Unresolved: ${result.unresolvedIds.join(", ")}`);
		if (result.draft) lines.push(`Unsubmitted draft (not a decision): ${JSON.stringify(result.draft)}`);
		lines.push(
			"An unanswered question grants nothing. Continue only with work that does not depend on it, and record a blocking gap where the plan lives.",
		);
	}
	return lines.join("\n");
}

type Phase = "options" | "note" | "free";

/** The terminal widget. Exported for tests; `runAsk` is the entry point. */
export function askWidget(topic: string, questions: AskQuestion[], signal?: AbortSignal) {
	return (tui: TUI, theme: Theme, _kb: unknown, done: (result: AskResult) => void) => {
		const screen = new Screen(tui, theme);
		const editor = new Editor(tui, editorTheme(theme));
		const answers: AskAnswer[] = [];
		let qIndex = 0;
		let optionIndex = questions[0].recommendedIndex ?? 0;
		let phase: Phase = "options";
		let settled = false;

		const finish = (cancelled: boolean) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", onAbort);
			done(settle(topic, questions, answers, cancelled));
		};
		const onAbort = () => finish(true);
		signal?.addEventListener("abort", onAbort, { once: true });

		const open = (next: Phase, text = "") => {
			phase = next;
			editor.setText(text);
			screen.refresh();
		};

		const advance = () => {
			editor.setText("");
			phase = "options";
			if (qIndex === questions.length - 1) return finish(false);
			qIndex++;
			optionIndex = questions[qIndex].recommendedIndex ?? 0;
			screen.win.reset();
			screen.refresh();
		};

		/** Reopens the previous question with its answer focused. Its note comes back on Enter. */
		let restoredNote = "";
		const back = () => {
			if (qIndex === 0) return;
			const previous = answers.pop();
			qIndex--;
			optionIndex = previous?.selectedIndex ?? questions[qIndex].recommendedIndex ?? 0;
			restoredNote = previous?.note ?? "";
			phase = previous?.freeText ? "free" : "options";
			editor.setText(previous?.freeText ?? "");
			screen.win.reset();
			screen.refresh();
		};

		editor.onChange = () => screen.refresh();
		editor.onSubmit = (value) => {
			const q = questions[qIndex];
			const text = textOrNull(value);
			if (phase === "free") {
				if (text === null) return; // An empty answer is not a decision; Esc goes back.
				answers.push(unchosen(q, text));
			} else {
				answers.push(chosen(q, optionIndex, text));
			}
			restoredNote = "";
			advance();
		};

		function handleInput(data: string) {
			if (settled) return;
			if (phase !== "options") {
				editorKey(editor, data, () => {
					phase = "options";
				});
				screen.refresh();
				return;
			}
			if (matchesKey(data, Key.escape)) return finish(true);
			if (screen.win.scroll(data)) return screen.repaint();

			const q = questions[qIndex];
			if (matchesKey(data, Key.up) || data === "k") optionIndex = Math.max(0, optionIndex - 1);
			else if (matchesKey(data, Key.down) || data === "j") optionIndex = Math.min(q.options.length - 1, optionIndex + 1);
			else if (data === "s") {
				answers.push(unchosen(q, null));
				return advance();
			} else if (data === "o") return open("free");
			else if (data === "b") return back();
			else if (matchesKey(data, Key.enter)) {
				if (q.allowNote === false) {
					answers.push(chosen(q, optionIndex, null));
					return advance();
				}
				return open("note", restoredNote);
			} else {
				// Digits move the focus and do not answer: every consequence is worth reading, and the
				// recommendation is already focused, so Enter alone is the fast path.
				const index = digitIndex(data, q.options.length);
				if (index === null) return;
				optionIndex = index;
			}
			screen.refresh();
		}

		function build(w: number): Page {
			const q = questions[qIndex];
			const body: string[] = [];
			if (q.context) {
				addPrefixed(body, w, " ", theme.fg("dim", q.context));
				body.push("");
			}
			addPrefixed(body, w, " ", theme.fg("text", theme.bold(q.prompt)));
			body.push("");

			q.options.forEach((opt, i) => {
				const focused = i === optionIndex;
				const from = body.length;
				let line = theme.fg(focused ? "accent" : "text", `${i + 1}. ${opt.label}`);
				if (q.recommendedIndex === i) line += `  ${theme.fg("success", "★ recommended")}`;
				if (phase === "note" && focused) line += `  ${theme.fg("success", "◆ your choice")}`;
				addPrefixed(body, w, focused && phase === "options" ? theme.fg("accent", "> ") : "  ", line);
				if (opt.consequence) addPrefixed(body, w, "     ", theme.fg("muted", opt.consequence));
				// Previews are long, so only the option in front of the user shows one.
				if (opt.preview && focused) {
					for (const raw of opt.preview.split("\n")) addPrefixed(body, w, "     │ ", theme.fg("dim", raw));
				}
				if (focused) screen.win.focus(from, body.length - 1);
			});
			body.push("");

			let hint: string;
			if (phase === "note") {
				addEditor(body, w, screen.win, editor, theme.fg("text", "Note for this decision (optional):"));
				hint = "Enter record · an empty note is fine · Esc back to the options";
			} else if (phase === "free") {
				addEditor(body, w, screen.win, editor, theme.fg("text", "None of these. Your own answer:"));
				hint = "Enter record as this decision · Esc back to the options";
			} else {
				hint = `↑↓ move · 1-${q.options.length} focus · Enter choose · o none of these · s skip${
					qIndex > 0 ? " · b back" : ""
				} · Esc end round`;
			}
			const title = `${topic} · ${qIndex + 1}/${questions.length}${q.title ? ` · ${q.title}` : ""}`;
			return { title, body, hint };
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

export type AskToolResult = { content: { type: "text"; text: string }[]; details: AskResult; isError?: boolean };

export async function runAsk(params: AskInput, ctx: ExtensionContext, signal?: AbortSignal): Promise<AskToolResult> {
	const { topic, questions } = params;
	const where = surface(ctx);
	if (where === "none") {
		return {
			content: [
				{
					type: "text",
					text: `${NO_UI} Ask the round as a numbered list in plain text: the options of each question, your recommendation marked, and that a note may be added.`,
				},
			],
			details: settle(topic, questions, [], true),
			isError: true,
		};
	}
	validateAsk(questions);

	let result: AskResult;
	if (signal?.aborted) result = settle(topic, questions, [], true);
	else if (where === "host") {
		result = parseHostAsk(topic, questions, await fromHost(ctx, "ask", { topic, questions, answers: [] }, signal));
	} else {
		result = await ctx.ui.custom<AskResult>(askWidget(topic, questions, signal), {
			blocked: { kind: "question", message: topic },
		});
	}
	return { content: [{ type: "text", text: askReport(questions, result) }], details: result };
}
