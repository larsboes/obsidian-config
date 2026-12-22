/**
 * pi-questions: `ask`, `quiz` and `narrow`, widgets that put a question to the human in the loop.
 *
 * The tools are registered at `session_start`, not at load time, so that two copies can load
 * without a conflict: a client such as Obsidian Learn passes its bundled copy with `-e` while the
 * user also has the package installed. The first copy registers; any later copy sees the tools
 * already exist and stays inactive. Pi refuses to load an extension whose tool names conflict, and
 * an extension cannot list other tools while it loads.
 */

import type { ExtensionAPI, Theme, ToolRenderResultOptions } from "@earendil-works/pi-coding-agent";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { AskParams, type AskResult, runAsk } from "./src/ask.ts";
import { NarrowParams, type NarrowResult, runNarrow } from "./src/narrow.ts";
import { QuizParams, type QuizDetails, runQuiz } from "./src/quiz.ts";
import { oneLine } from "./src/ui.ts";

export { HOST_PROTOCOL } from "./src/host.ts";

export const TOOL_NAMES = ["ask", "quiz", "narrow"] as const;

function callLine(theme: Theme, name: string, topic: unknown, count: number, noun: string): Text {
	return new Text(
		`${theme.fg("toolTitle", theme.bold(`${name} `))}${theme.fg("muted", `${typeof topic === "string" ? topic : ""} `)}${theme.fg(
			"dim",
			`(${count} ${noun}${count === 1 ? "" : "s"})`,
		)}`,
		0,
		0,
	);
}

/** The tool's own text, for a result without answers (an error or an empty round). */
function plainResult(result: { content: { type: string; text?: string }[] }, theme: Theme): Text {
	const first = result.content[0];
	return new Text(theme.fg("warning", first?.type === "text" ? (first.text ?? "") : ""), 0, 0);
}

export const askTool = defineTool({
	name: "ask",
	label: "Ask",
	executionMode: "sequential",
	description:
		"Ask the user a batched round of decision questions. Each question has 2-4 mutually exclusive options (at most 9), a one-line consequence per option including its cost, an optional preview for the highlighted option (folder layout, config, data model), and your recommendation, marked ★ and focused so Enter accepts it. The user picks an option and may attach a note. If no option fits, they answer in their own words; that comes back as `freeText` and means the option set was wrong. `s` skips a question and leaves it open. Returns each decision with its note and whether it overruled your recommendation.",
	promptSnippet: "Ask the user a round of decision questions, each with options, your recommendation and an optional note",
	promptGuidelines: [
		"Use ask for a fork that belongs to the user: 2-4 mutually exclusive options, a one-line consequence each, your recommendation given first, and a preview when the choice has a shape. Carry the user's notes into what you write next; they are the reasoning.",
		"Do not use ask for what you can measure yourself, for a question whose answer changes nothing, or to re-confirm a settled plan. Decide those, say so, and continue.",
		"A skipped or cancelled ask question grants nothing. There is no timeout and no pending queue.",
	],
	parameters: AskParams,

	execute(_id, params, signal, _onUpdate, ctx) {
		return runAsk(params, ctx, signal);
	},

	renderCall(args, theme) {
		return callLine(theme, "ask", args.topic, Array.isArray(args.questions) ? args.questions.length : 0, "question");
	},

	renderResult(result, { expanded }: ToolRenderResultOptions, theme) {
		const details = result.details as AskResult | undefined;
		if (!details || details.answers.length === 0) return plainResult(result, theme);
		const fold = (s: string) => (expanded ? s : oneLine(s));
		const answered = details.answers.filter((a) => !a.skipped).length;
		const overruled = details.answers.filter((a) => a.followedRecommendation === false).length;
		let text = theme.fg("success", `◆ ${answered}/${answered + details.unresolvedIds.length} decided`);
		if (overruled > 0) text += theme.fg("warning", ` · ${overruled} overruled your recommendation`);
		if (details.cancelled) text += theme.fg("warning", " (stopped early)");
		for (const a of details.answers) {
			const value = a.skipped
				? theme.fg("warning", "skipped, still open")
				: a.freeText !== null
					? theme.fg("accent", `none of the options: ${fold(a.freeText)}`)
					: theme.fg("text", a.label ?? "");
			text += `\n  ${theme.fg("muted", `${a.title ?? a.id}:`)} ${value}`;
			if (a.note) text += `\n    ${theme.fg("dim", `note: ${fold(a.note)}`)}`;
		}
		return new Text(text, 0, 0);
	},
});

export const quizTool = defineTool({
	name: "quiz",
	label: "Quiz",
	executionMode: "sequential",
	description:
		"Ask the learner graded multiple-choice questions with immediate feedback. Use it to probe the edge of what they hold, to ask for a prediction before teaching a step, and to check a step after teaching it. Each question carries its correct answer and an explanation; the widget grades on selection and always offers 'I don't know'. Before answering, the learner can type their thinking and set a confidence (0-100); read both, not only the verdict. After the reveal they can add a reason and contest the grading. Settle a contest with mode: 'review': pass your revised verdict, and the learner accepts it or pushes back.",
	promptSnippet: "Ask graded multiple-choice questions and grade them on the spot",
	promptGuidelines: [
		"Use quiz to measure what a learner holds: give every question its correct answer and a 1-3 sentence explanation. Leave 'I don't know' out of the options; quiz adds it.",
		'When quiz returns a contested answer, weigh the learner\'s reason, then call quiz with mode: "review" and your revised verdict before you move on.',
	],
	parameters: QuizParams,

	execute(_id, params, signal, _onUpdate, ctx) {
		return runQuiz(params, ctx, signal);
	},

	renderCall(args, theme) {
		const review = args.mode === "review";
		const count = (review ? args.reviews : args.questions)?.length ?? 0;
		return callLine(theme, "quiz", args.topic, count, review ? "review" : "question");
	},

	renderResult(result, _options, theme) {
		const details = result.details as QuizDetails | undefined;
		const status = details?.cancelled ? theme.fg("warning", " (stopped early)") : "";
		if (details && "outcomes" in details) {
			if (details.outcomes.length === 0) return plainResult(result, theme);
			const pushed = details.outcomes.filter((o) => !o.accepted).length;
			const summary =
				pushed === 0
					? `${theme.fg("success", "✓")}  ${theme.fg("text", `review: ${details.outcomes.length} accepted`)}`
					: `${theme.fg("warning", "⚑")}  ${theme.fg("text", `review: ${pushed} pushed back`)}`;
			return new Text(summary + status, 0, 0);
		}
		if (!details || details.answers.length === 0) return plainResult(result, theme);
		const marks = details.answers
			.map((a) => {
				const mark = a.correct ? theme.fg("success", "✓") : a.idk ? theme.fg("warning", "?") : theme.fg("error", "✗");
				return a.contested ? mark + theme.fg("warning", "⚑") : mark;
			})
			.join(" ");
		const score = details.answers.filter((a) => a.correct).length;
		return new Text(`${marks}  ${theme.fg("text", `${score}/${details.answers.length} correct`)}${status}`, 0, 0);
	},
});

export const narrowTool = defineTool({
	name: "narrow",
	label: "Narrow",
	executionMode: "sequential",
	description:
		"Show the user a pile of candidates to keep, drop or leave, one keystroke each. Use it when there are more candidates than a decision can hold: ask is single-select and caps at nine options. Space or Enter keeps and advances, s skips, x drops with a reason, u undoes, d finishes. Returns the kept candidates, the dropped ones with their reasons, and the undecided ones.",
	promptSnippet: "Let the user keep or drop a pile of candidates, one keystroke each",
	promptGuidelines: [
		"Use narrow when there are more candidates than a decision can hold. Put the strongest first and give each a different rationale. If nothing is kept, say the round produced nothing worth deciding about.",
		"Do not propose a candidate that narrow dropped again unless its reason no longer holds.",
	],
	parameters: NarrowParams,

	execute(_id, params, signal, _onUpdate, ctx) {
		return runNarrow(params, ctx, signal);
	},

	renderCall(args, theme) {
		return callLine(theme, "narrow", args.topic, Array.isArray(args.candidates) ? args.candidates.length : 0, "candidate");
	},

	renderResult(result, _options, theme) {
		const details = result.details as NarrowResult | undefined;
		if (!details || details.verdicts.length === 0) return plainResult(result, theme);
		const kept = details.verdicts.filter((v) => v.kept).length;
		const dropped = details.verdicts.length - kept;
		const status = details.cancelled ? theme.fg("warning", " (stopped early)") : "";
		return new Text(
			`${theme.fg("success", `◆ ${kept} kept`)}${dropped ? theme.fg("muted", ` · ${dropped} dropped`) : ""}${status}`,
			0,
			0,
		);
	},
});

export default function questions(pi: ExtensionAPI): void {
	pi.on("session_start", () => {
		const existing = new Set(pi.getAllTools().map((t) => t.name));
		if (TOOL_NAMES.some((name) => existing.has(name))) return; // Another copy, or this one in an earlier session.
		pi.registerTool(askTool);
		pi.registerTool(quizTool);
		pi.registerTool(narrowTool);
	});
}
