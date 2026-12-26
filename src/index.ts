import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { ModelCatalog } from "./chat/catalog.ts";
import { setupHint } from "./chat/setup-hint.ts";
import { openChat } from "./chat.ts";
import { command } from "./cli/command.ts";
import { help } from "./cli/help.ts";
import { openSession } from "./cli/open-session.ts";
import { parseOptions } from "./cli/parse-options.ts";
import { runTerminal } from "./ui/terminal.ts";

async function main(): Promise<void> {
  const values = parseOptions();
  if (values.help) return console.log(help);
  const models = await ModelRuntime.create();
  try {
    if (values.list) {
      const catalog = await ModelCatalog.load(models);
      if (catalog.empty) console.error(setupHint);
      for (const name of catalog.names) console.log(name);
      return;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY)
      throw new Error("Durandal needs an interactive terminal.");
    const { session, storage } = await openSession(values.session);
    await runTerminal(
      (signal: AbortSignal): ReturnType<typeof openChat> =>
        openChat(storage, models, { ...values, discoverTools: true, signal }),
      session,
      models,
      values,
    );
    if (storage.exists()) console.log(`Resume with ${command} --session ${session}`);
  } finally {
    await models.dispose();
  }
}
main().catch((error: unknown): void => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
