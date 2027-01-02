import type { SessionScope } from "@durandal/hooks/approvals";
import type { Approval } from "@durandal/hooks/decision";
import type { ToolHookCall } from "@earendil-works/pi-durable";
import {
  isKeyRelease,
  matchesKey,
  type TuiAltScreen,
  truncateToWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { style } from "./style.ts";
import type { TerminalStatus } from "./terminal-status.ts";
import { escapeTerminalText } from "./terminal-text.ts";

const { bold, clean, dim } = style;

type Scope = Extract<Approval, "session-path" | "allow-from-base" | "session-tool">;
type Choice = { label: string; decision: Exclude<Approval, Scope> | "session" };

const allChoices: readonly Choice[] = [
  { label: "allow this time", decision: "once" },
  { label: "allow for this session", decision: "session" },
  { label: "deny", decision: "deny" },
  { label: "deny tool for this session", decision: "deny-session" },
];

export async function requestApproval(
  tui: TuiAltScreen,
  call: ToolHookCall,
  signal?: AbortSignal,
  agent: string = "root",
  base?: string,
  status?: TerminalStatus,
  session?: SessionScope,
  reason?: string,
): Promise<Approval> {
  if (signal?.aborted) return "deny";
  const answer = Promise.withResolvers<Approval>();
  const deny = (): void => answer.resolve("deny");
  const { path, ...details } = call.arguments;
  const hasPath = typeof path === "string";
  const scopes: { decision: Scope; label: string }[] = [];
  const choices =
    session === "once"
      ? allChoices.filter(
          (choice: Choice): boolean => choice.decision === "once" || choice.decision === "deny",
        )
      : allChoices;
  const transfer = call.name === "copy_to_container" || call.name === "extract_container_files";
  if (hasPath && !transfer && (!session || session === "path")) {
    scopes.push({ decision: "session-path", label: "only this path" });
    if (base && !session)
      scopes.push({
        decision: "allow-from-base",
        label: `within ${clean(escapeTerminalText(base))}`,
      });
  }
  if (session !== "once" && session !== "path")
    scopes.push({
      decision: "session-tool",
      label: transfer
        ? "this container and both paths"
        : session === "origin"
          ? "this origin, plain pages only"
          : session === "origin-query"
            ? "this origin, page queries only"
            : session
              ? `only this ${session}`
              : hasPath
                ? "ordinary paths only"
                : "all calls",
    });
  let scopeIndex = 0;
  let selected = choices.findIndex((choice: Choice): boolean => choice.decision === "deny");
  let offset = 0;
  const preview =
    (reason ? `${escapeTerminalText(reason)}\n` : "") +
    escapeTerminalText(JSON.stringify({ path, ...details }, null, 2), true);
  const dialog = {
    capturesViewportInput: true,
    invalidate(): void {},
    render(width: number): string[] {
      const inner = Math.max(1, width - 4);
      const lines = wrapTextWithAnsi(preview, inner);
      const count = Math.max(1, tui.terminal.rows - 11);
      offset = Math.min(offset, Math.max(0, lines.length - count));
      const more =
        lines.length > count ? ` · PgUp/PgDn ${offset + 1}–${offset + count}/${lines.length}` : "";
      const scope = scopes[scopeIndex];
      return [
        style.divider(width),
        style.warning(bold(`  Allow ${clean(escapeTerminalText(call.name))}?`)) +
          dim(` · ${escapeTerminalText(agent)}`),
        ...lines.slice(offset, offset + count).map((s: string): string => `  ${s}`),
        "",
        ...choices.map(({ label }: Choice, i: number): string =>
          style.choice(label, selected === i),
        ),
        scope
          ? `  Session scope  ${bold(scope.label)}${scopes.length > 1 ? ` ${dim("· Tab to change")}` : ""}`
          : "",
        dim(`  ↑↓ choose · Enter confirm · Esc deny${more}`),
        style.divider(width),
      ].map((row: string): string => truncateToWidth(row, width));
    },
    handleInput(data: string): void {
      if (isKeyRelease(data)) return;
      if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c") || matchesKey(data, "ctrl+d"))
        deny();
      else if (matchesKey(data, "tab") && scopes.length > 1)
        scopeIndex = (scopeIndex + 1) % scopes.length;
      else if (matchesKey(data, "up")) selected = (selected + choices.length - 1) % choices.length;
      else if (matchesKey(data, "down")) selected = (selected + 1) % choices.length;
      else if (matchesKey(data, "pageUp"))
        offset = Math.max(0, offset - Math.max(1, tui.terminal.rows - 11));
      else if (matchesKey(data, "pageDown")) offset += Math.max(1, tui.terminal.rows - 11);
      else if (matchesKey(data, "enter")) {
        const decision = choices[selected]?.decision;
        const grant = decision === "session" ? scopes[scopeIndex]?.decision : decision;
        answer.resolve(grant ?? "deny");
      }
      tui.requestRender();
    },
  };
  const overlay = tui.showOverlay(dialog, { width: "100%" });
  signal?.addEventListener("abort", deny, { once: true });
  try {
    status?.block("permission");
    return await answer.promise;
  } finally {
    signal?.removeEventListener("abort", deny);
    overlay.hide();
    status?.unblock();
  }
}
