/**
 * Where a widget can run.
 *
 * In the terminal, each tool draws its own widget with `ctx.ui.custom`. RPC mode forwards no custom
 * components, so an RPC client that can draw the widget itself opts in by setting
 * `PI_QUESTIONS_CLIENT` to `HOST_PROTOCOL`. The exchange then rides on a plain dialog: the title is
 * `<HOST_PROTOCOL> <widget>`, the prefill is the tool's parameters as JSON, and the client answers
 * with the result object the terminal widget would return, as JSON.
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

/** The value of `PI_QUESTIONS_CLIENT` that opts an RPC client into drawing the widgets. */
export const HOST_PROTOCOL = "pi-questions/v1";

/** The widget names a host client receives in the dialog title. */
export type HostWidget = "ask" | "quiz" | "quiz-review" | "narrow";

export type Surface = "tui" | "host" | "none";

export function surface(ctx: ExtensionContext, env: NodeJS.ProcessEnv = process.env): Surface {
	if (ctx.mode === "tui") return "tui";
	if (ctx.mode === "rpc" && env.PI_QUESTIONS_CLIENT === HOST_PROTOCOL) return "host";
	return "none";
}

/** The start of every tool's answer when there is nobody to ask. */
export const NO_UI = "Interactive UI unavailable (non-interactive mode).";

/**
 * Hands one widget to the RPC client and returns its parsed answer.
 *
 * It uses an `input` dialog, the one that takes an abort signal; the parameters are its
 * placeholder. A dismissed dialog or an answer that is not JSON returns undefined. Each caller
 * validates the shape, so a broken client stops the round, not the session.
 */
export async function fromHost(
	ctx: ExtensionContext,
	widget: HostWidget,
	params: unknown,
	signal?: AbortSignal,
): Promise<unknown> {
	const raw = await ctx.ui.input(`${HOST_PROTOCOL} ${widget}`, JSON.stringify(params), { signal });
	if (raw === undefined) return undefined;
	try {
		return JSON.parse(raw) as unknown;
	} catch {
		return undefined;
	}
}

/** True when `value` is an object whose `key` is an array. */
export function hasList(value: unknown, key: string): value is Record<string, unknown[]> {
	return typeof value === "object" && value !== null && Array.isArray((value as Record<string, unknown>)[key]);
}
