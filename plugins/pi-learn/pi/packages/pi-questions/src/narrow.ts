/**
 * `narrow`: winnow a pile of candidates down to the ones worth deciding about.
 *
 * `ask` is single-select and caps at nine options, so "keep 3 of these 30" has no shape there.
 * The keys suit one linear pass, because the risk with a long list is that nobody winnows it:
 * Space or Enter keeps the focused candidate and advances, `s` skips, `x` drops with a reason,
 * `u` retracts a verdict, and `d` finishes. Enter keeps rather than finishes because `ask` trains
 * Enter as "accept the focused item"; no accept key can end a pass.
 */

import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Editor, Key, matchesKey, type TUI } from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";
import { fromHost, hasList, NO_UI, surface } from "./host.ts";
import { addEditor, addPrefixed, editorKey, editorTheme, type Page, Screen, textOrNull } from "./ui.ts";

export const NarrowParams = Type.Object({
	topic: Type.String({ description: "What is being narrowed, e.g. 'Round 1 — how to cut session cost'." }),
	candidates: Type.Array(
		Type.Object({
			id: Type.String({ description: "Short unique id, e.g. 'c1'." }),
			oneLine: Type.String({ description: "The candidate in one line. This is what gets read." }),
			generator: Type.Optional(
				Type.String({
					description:
						"The move that produced it (analogy, inversion, constraint removal, extreme scale, recombination). Two candidates from one generator are often one idea twice.",
				}),
			),
			cost: Type.Optional(Type.String({ description: "One line on what it costs, if known." })),
			firstTest: Type.Optional(Type.String({ description: "The cheapest check that would show whether it works." })),
			preview: Type.Optional(Type.String({ description: "Block shown while the candidate is focused." })),
		}),
		{ minItems: 1, description: "Candidates to winnow, strongest first." },
	),
});

export type NarrowInput = Static<typeof NarrowParams>;
export type NarrowCandidate = NarrowInput["candidates"][number];

export interface NarrowVerdict {
	id: string;
	kept: boolean;
	/** Why it was dropped, in the user's words. Null when kept or dropped without a reason. */
	why: string | null;
}

export interface NarrowResult {
	topic: string;
	verdicts: NarrowVerdict[];
	cancelled: boolean;
}

/*
 * Verdict state as pure functions. Each returns a new array, so the widget has one assignment per
 * gesture and the tests can drive them directly.
 */

/** Keeps a candidate. Idempotent: a repeated keep cannot retract it; `u` does that. */
export function keepVerdict(verdicts: NarrowVerdict[], id: string): NarrowVerdict[] {
	return [...verdicts.filter((v) => v.id !== id), { id, kept: true, why: null }];
}

/** Drops a candidate. A blank reason is stored as null. */
export function dropVerdict(verdicts: NarrowVerdict[], id: string, why: string): NarrowVerdict[] {
	return [...verdicts.filter((v) => v.id !== id), { id, kept: false, why: textOrNull(why) }];
}

/** Removes a verdict, so the candidate is undecided again. */
export function undecideVerdict(verdicts: NarrowVerdict[], id: string): NarrowVerdict[] {
	return verdicts.filter((v) => v.id !== id);
}

export function validateNarrow(candidates: NarrowCandidate[]): void {
	const ids = new Set<string>();
	for (const c of candidates) {
		if (ids.has(c.id)) throw new Error(`narrow: duplicate candidate id "${c.id}"`);
		ids.add(c.id);
	}
}

export function narrowReport(candidates: NarrowCandidate[], result: NarrowResult): string {
	const byId = new Map(candidates.map((c) => [c.id, c]));
	const kept = result.verdicts.filter((v) => v.kept);
	const dropped = result.verdicts.filter((v) => !v.kept);
	const decided = new Set(result.verdicts.map((v) => v.id));
	const undecided = candidates.filter((c) => !decided.has(c.id));
	const lines = [
		result.cancelled
			? `Narrowing stopped early: ${kept.length} kept, ${dropped.length} dropped, ${undecided.length} not reached.`
			: `Narrowed: ${kept.length} kept, ${dropped.length} dropped, ${undecided.length} undecided.`,
	];
	if (kept.length > 0) {
		lines.push("Kept:");
		for (const v of kept) {
			const c = byId.get(v.id);
			lines.push(`  ${v.id}: ${c?.oneLine ?? "?"}${c?.generator ? ` (${c.generator})` : ""}`);
		}
		lines.push("These are the options on the table. Weigh them, or put the decision to the user with ask.");
	}
	if (dropped.length > 0) {
		lines.push("Dropped:");
		for (const v of dropped) lines.push(`  ${v.id}: ${byId.get(v.id)?.oneLine ?? "?"}${v.why ? `, because ${v.why}` : ""}`);
		// The reasons stop the next round from producing the same candidates again.
		lines.push("Do not propose a dropped candidate again unless its reason no longer holds.");
	}
	if (undecided.length > 0) lines.push(`Undecided, so not on the table: ${undecided.map((c) => c.id).join(", ")}`);
	return lines.join("\n");
}

/** The widget. Exported for tests; `runNarrow` is the entry point. */
export function narrowWidget(topic: string, candidates: NarrowCandidate[], signal?: AbortSignal) {
	return (tui: TUI, theme: Theme, _kb: unknown, done: (result: NarrowResult) => void) => {
		const screen = new Screen(tui, theme);
		const editor = new Editor(tui, editorTheme(theme));
		let verdicts: NarrowVerdict[] = [];
		let index = 0;
		let reasoning = false;
		let settled = false;

		const finish = (cancelled: boolean) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", onAbort);
			done({ topic, verdicts, cancelled });
		};
		const onAbort = () => finish(true);
		signal?.addEventListener("abort", onAbort, { once: true });

		/** Stops at the last candidate: wrapping would revisit decided ones without saying so. */
		const move = (delta: number) => {
			index = Math.max(0, Math.min(candidates.length - 1, index + delta));
		};
		const current = () => candidates[index].id;

		editor.onChange = () => screen.refresh();
		editor.onSubmit = (value) => {
			verdicts = dropVerdict(verdicts, current(), value);
			reasoning = false;
			editor.setText("");
			move(1);
			screen.refresh();
		};

		function handleInput(data: string) {
			if (settled) return;
			if (reasoning) {
				editorKey(editor, data, () => {
					reasoning = false;
				});
				screen.refresh();
				return;
			}
			if (matchesKey(data, Key.escape)) return finish(true);
			if (screen.win.scroll(data)) return screen.repaint();
			if (data === "d") return finish(false);

			if (matchesKey(data, Key.up) || data === "k") move(-1);
			else if (matchesKey(data, Key.down) || data === "j") move(1);
			// Some terminals send Space in a form `matchesKey` does not match, so the raw byte counts too.
			else if (matchesKey(data, Key.space) || data === " " || matchesKey(data, Key.enter)) {
				verdicts = keepVerdict(verdicts, current());
				move(1);
			} else if (data === "s") move(1);
			else if (data === "u") verdicts = undecideVerdict(verdicts, current());
			else if (data === "x") {
				reasoning = true;
				editor.setText(verdicts.find((v) => v.id === current())?.why ?? "");
			} else return;
			screen.refresh();
		}

		function build(w: number): Page {
			const kept = verdicts.filter((v) => v.kept).length;
			const dropped = verdicts.length - kept;
			const body: string[] = [];
			candidates.forEach((c, i) => {
				const focused = i === index;
				const verdict = verdicts.find((v) => v.id === c.id);
				const from = body.length;
				const box = verdict ? (verdict.kept ? theme.fg("success", "[keep] ") : theme.fg("error", "[drop] ")) : "[    ] ";
				let line = `${box}${theme.fg(focused ? "accent" : "text", c.oneLine)}`;
				if (c.generator) line += `  ${theme.fg("dim", `(${c.generator})`)}`;
				addPrefixed(body, w, focused ? theme.fg("accent", "> ") : "  ", line);
				if (c.cost) addPrefixed(body, w, "     ", theme.fg("muted", c.cost));
				if (verdict?.why) addPrefixed(body, w, "     ", theme.fg("muted", `dropped: ${verdict.why}`));
				if (focused) {
					if (c.firstTest) addPrefixed(body, w, "     ", theme.fg("dim", `first test: ${c.firstTest}`));
					if (c.preview) for (const raw of c.preview.split("\n")) addPrefixed(body, w, "     │ ", theme.fg("dim", raw));
					screen.win.focus(from, body.length - 1);
				}
			});
			body.push("");

			let hint = "↑↓ move · Space/Enter keep → · s skip → · x drop → · u undecide · d finish · Esc stop";
			if (reasoning) {
				addEditor(body, w, screen.win, editor, theme.fg("text", `Why drop it? (${current()})`));
				hint = "Enter record · an empty reason is fine · Esc cancel";
			}
			const undecided = candidates.length - verdicts.length;
			return { title: `${topic} · ${kept} kept · ${dropped} dropped · ${undecided} undecided`, body, hint };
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

export type NarrowToolResult = { content: { type: "text"; text: string }[]; details: NarrowResult; isError?: boolean };

export async function runNarrow(params: NarrowInput, ctx: ExtensionContext, signal?: AbortSignal): Promise<NarrowToolResult> {
	const { topic, candidates } = params;
	const empty: NarrowResult = { topic, verdicts: [], cancelled: true };
	const where = surface(ctx);
	if (where === "none") {
		return {
			content: [{ type: "text", text: `${NO_UI} List the candidates as a numbered list in plain text and ask which to keep.` }],
			details: empty,
			isError: true,
		};
	}
	validateNarrow(candidates);
	let result = empty;
	if (signal?.aborted) result = empty;
	else if (where === "host") {
		const reply = await fromHost(ctx, "narrow", { topic, candidates }, signal);
		if (hasList(reply, "verdicts")) result = reply as unknown as NarrowResult;
	} else {
		result = await ctx.ui.custom<NarrowResult>(narrowWidget(topic, candidates, signal), {
			blocked: { kind: "question", message: topic },
		});
	}
	return { content: [{ type: "text", text: narrowReport(candidates, result) }], details: result };
}
