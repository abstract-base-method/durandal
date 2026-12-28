import { cleanSearch } from "@durandal/tools";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { ModelCatalog } from "./chat/catalog.ts";
import { setupHint } from "./chat/setup-hint.ts";
import { openChat } from "./chat.ts";
import { command, isCleanCommand } from "./cli/command.ts";
import { help } from "./cli/help.ts";
import { openSession } from "./cli/open-session.ts";
import { parseOptions } from "./cli/parse-options.ts";
import { runTerminal } from "./ui/terminal.ts";
import { escapeTerminalText } from "./ui/terminal-text.ts";

async function main(): Promise<void> {
  if (isCleanCommand()) {
    const stopped = await cleanSearch();
    return console.log(
      stopped
        ? "Stopped Durandal's SearXNG container."
        : "No running Durandal SearXNG container found.",
    );
  }
  const values = parseOptions();
  if (values.help) return console.log(help());
  const models = await ModelRuntime.create();
  try {
    if (values.list) {
      const catalog = await ModelCatalog.load(models);
      if (catalog.empty) console.error(setupHint);
      for (const name of catalog.names) console.log(escapeTerminalText(name));
      return;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY)
      throw new Error("Durandal needs an interactive terminal.");
    const { storage } = await openSession(values.session);
    const session = await runTerminal(
      (signal: AbortSignal): ReturnType<typeof openChat> =>
        openChat(storage, models, { ...values, discoverTools: true, signal }),
      models,
      values,
    );
    if (session) console.log(`Resume with ${command} --session ${session}`);
  } finally {
    await models.dispose();
  }
}
main().catch((error: unknown): void => {
  console.error(escapeTerminalText(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
