/**
 * The frame every widget draws in: a header line, a scrollable body and a key hint, between two
 * rules. Widgets build their content; this module owns caching, scrolling and wrapping.
 */

import type { Theme } from "@earendil-works/pi-coding-agent";
import {
	type Editor,
	type EditorTheme,
	Key,
	matchesKey,
	renderLatex,
	type TUI,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

// The inline delimiters of the pi-tui Markdown renderer. `$` math needs no space inside either
// delimiter and no digit after the closing `$`, so prices such as "$5 and $10" stay text.
const INLINE_MATH = /\$\$([^$\n]+?)\$\$|\\\((.+?)\\\)|\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g;

/** Renders inline LaTeX as Unicode. Keeps the source when pi-tui cannot render it on one line. */
export function renderInlineMath(text: string): string {
	return text.replace(INLINE_MATH, (raw, dollars?: string, parens?: string, single?: string) => {
		const rendered = renderLatex(dollars ?? parens ?? single ?? "");
		return rendered === undefined || rendered.includes("\n") ? raw : rendered;
	});
}

/** Folds multi-line user text onto one line for summaries. */
export function oneLine(text: string): string {
	return text.replace(/\s*\n\s*/g, " / ");
}

/** Trimmed text, or null when nothing is left. */
export function textOrNull(value: string): string | null {
	const text = value.trim();
	return text.length > 0 ? text : null;
}

/** Wraps `text` and prefixes the first line; continuation lines are indented to match. */
export function addPrefixed(lines: string[], width: number, prefix: string, text: string): void {
	const rendered = renderInlineMath(text);
	const pw = visibleWidth(prefix);
	if (pw >= width) {
		lines.push(...wrapTextWithAnsi(prefix + rendered, Math.max(1, width)));
		return;
	}
	const wrapped = wrapTextWithAnsi(rendered, Math.max(1, width - pw));
	const indent = " ".repeat(pw);
	wrapped.forEach((line, i) => lines.push(`${i === 0 ? prefix : indent}${line}`));
}

export function editorTheme(theme: Theme): EditorTheme {
	return {
		borderColor: (s) => theme.fg("border", s),
		selectList: {
			selectedPrefix: (t) => theme.fg("accent", t),
			selectedText: (t) => theme.fg("accent", t),
			description: (t) => theme.fg("muted", t),
			scrollInfo: (t) => theme.fg("dim", t),
			noMatch: (t) => theme.fg("warning", t),
		},
	};
}

function terminalRows(tui: TUI): number {
	return tui.terminal?.rows ?? 24;
}

/**
 * Rows one widget may take. A `ctx.ui.custom` component in the editor slot is drawn at whatever
 * height `render()` returns, so an unbounded round would push the transcript it asks about off the
 * screen. Seven tenths of the terminal keeps both readable.
 */
export function widgetRows(rows: number): number {
	return Math.max(4, Math.min(rows - 1, Math.floor(rows * 0.7)));
}

/**
 * The scrollable body between the header and the hint.
 *
 * pi's `ScrollView` is cropped by the TUI layout engine, which a component in the editor slot never
 * passes through, so the window is cut here. With `follow` set, the window keeps the focused block
 * in view with the least movement. A hand scroll clears `follow`, and the window stays where the
 * reader put it until the focus moves again. A new question starts at the top: following its focus
 * would scroll the prompt away before anyone read it.
 */
export class BodyWindow {
	private top = 0;
	private anchor: [number, number] = [0, 0];
	private view = 0;
	private startAtTop = true;
	follow = false;

	/** Records the body lines of the focused block while the body is built. */
	focus(from: number, to: number = from): void {
		this.anchor = [from, Math.max(from, to)];
	}

	/** Opens the next page at the top of its body. */
	reset(): void {
		this.startAtTop = true;
	}

	/**
	 * Moves the window. Returns true when `data` was a scroll key.
	 *
	 * Ctrl+U/Ctrl+D is the advertised pair: in pi's fullscreen mode, PageUp, PageDown, Home and End
	 * scroll the transcript before a component in the editor slot sees them. PageUp/PageDown still
	 * work in regular mode.
	 */
	scroll(data: string): boolean {
		const page = Math.max(1, this.view - 1);
		const half = Math.max(1, Math.floor(this.view / 2));
		let next: number;
		if (matchesKey(data, Key.pageUp)) next = this.top - page;
		else if (matchesKey(data, Key.pageDown)) next = this.top + page;
		else if (matchesKey(data, Key.ctrl("u"))) next = this.top - half;
		else if (matchesKey(data, Key.ctrl("d"))) next = this.top + half;
		else return false;
		this.follow = false;
		this.top = Math.max(0, next); // `cut` clamps against the body it gets.
		return true;
	}

	/** The visible body lines, and how many are hidden above and below. */
	cut(body: string[], maxRows: number): { lines: string[]; above: number; below: number } {
		const view = Math.max(1, Math.min(maxRows, body.length));
		this.view = view;
		if (this.startAtTop) {
			this.startAtTop = false;
			this.follow = false;
			this.top = 0;
		}
		if (body.length <= view) {
			this.top = 0;
			return { lines: body, above: 0, below: 0 };
		}
		if (this.follow) {
			// Align the block's end with the bottom edge to keep the text above it in view. A block
			// taller than the window keeps its first line.
			const [from, to] = this.anchor;
			this.top = Math.max(0, Math.min(from, to - view + 1));
		}
		this.top = Math.max(0, Math.min(this.top, body.length - view));
		return { lines: body.slice(this.top, this.top + view), above: this.top, below: body.length - this.top - view };
	}
}

/** ` ▲ 4 · ▼ 9 · ^U/^D ` while lines are hidden, else "". */
export function hiddenLabel(view: { above: number; below: number }): string {
	const parts: string[] = [];
	if (view.above > 0) parts.push(`▲ ${view.above}`);
	if (view.below > 0) parts.push(`▼ ${view.below}`);
	return parts.length > 0 ? ` ${parts.join(" · ")} · ^U/^D ` : "";
}

/** What one widget draws for the current state. */
export interface Page {
	/** Shown muted under the top rule; does not scroll. */
	title: string;
	body: string[];
	/** Key hint above the bottom rule; does not scroll. Empty for none. */
	hint: string;
}

/**
 * Cache, scroll window and frame for one widget.
 *
 * The cache is keyed by width and terminal rows: the TUI repaints on a resize without calling
 * `invalidate()`, and the window is measured against the terminal height.
 */
export class Screen {
	readonly win = new BodyWindow();
	private key = "";
	private lines: string[] | undefined;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
	) {}

	/** Repaints and brings the focused block into view. */
	refresh(): void {
		this.lines = undefined;
		this.win.follow = true;
		this.tui.requestRender();
	}

	/** Repaints after a hand scroll, without following the focus. */
	repaint(): void {
		this.lines = undefined;
		this.tui.requestRender();
	}

	invalidate(): void {
		this.lines = undefined;
	}

	render(width: number, build: (width: number) => Page): string[] {
		const rows = terminalRows(this.tui);
		const key = `${width}x${rows}`;
		if (this.lines !== undefined && this.key === key) return this.lines;
		const w = Math.max(1, width);
		const { title, body, hint } = build(w);
		const head: string[] = [];
		addPrefixed(head, w, " ", this.theme.fg("muted", title));
		head.push("");
		const foot: string[] = [];
		if (hint !== "") addPrefixed(foot, w, " ", this.theme.fg("dim", hint));
		// Two rules frame the widget; the top one carries the scroll position, so it costs no row.
		const view = this.win.cut(body, widgetRows(rows) - head.length - foot.length - 2);
		const label = hiddenLabel(view);
		const rule = "─".repeat(w);
		const top =
			label === "" || visibleWidth(label) + 2 >= w ? rule : `─${label}${"─".repeat(w - 1 - visibleWidth(label))}`;
		this.lines = [
			this.theme.fg("accent", top),
			...head,
			...view.lines,
			...foot,
			this.theme.fg("accent", rule),
		];
		this.key = key;
		return this.lines;
	}
}

/**
 * Adds a labelled editor block to `body` and focuses the window on it.
 * Returns nothing; the caller sets its own hint.
 */
export function addEditor(body: string[], width: number, win: BodyWindow, editor: Editor, label: string): void {
	const from = body.length;
	body.push(` ${label}`);
	for (const line of editor.render(Math.max(1, width - 1))) body.push(` ${line}`);
	body.push("");
	win.focus(from, body.length - 1);
}

/**
 * Routes a key to an open editor. Esc clears the editor and calls `close`.
 * Every other key goes to the editor.
 */
export function editorKey(editor: Editor, data: string, close: () => void): void {
	if (matchesKey(data, Key.escape)) {
		editor.setText("");
		close();
		return;
	}
	editor.handleInput(data);
}

/** A single digit 1-9 as a 0-based index below `count`, else null. */
export function digitIndex(data: string, count: number): number | null {
	if (!/^[1-9]$/.test(data)) return null;
	const index = Number(data) - 1;
	return index < count ? index : null;
}
