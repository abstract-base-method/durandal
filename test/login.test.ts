import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  fauxProvider,
  InMemoryCredentialStore,
  type OAuthCredential,
  type ProviderAuthInteraction,
} from "@earendil-works/pi-ai";
import { initTheme, LoginDialogComponent, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import { openChat } from "../src/chat.ts";
import { login } from "../src/ui/login.ts";
import { promptUser } from "../src/ui/prompt-user.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

test("Pi subscription sign-in updates the available models without restarting", {
  timeout: 6000,
}, async (t: TestContext): Promise<void> => {
  const credentials = new InMemoryCredentialStore();
  const runtime = await ModelRuntime.create({
    credentials,
    modelsPath: null,
    refreshOnCreate: false,
  });
  const providerId = "durandal-test";
  const device = Promise.withResolvers<void>();
  const authorized = Promise.withResolvers<void>();
  const fake = fauxProvider({ provider: providerId, models: [{ id: "example" }] });
  runtime.registerNativeProvider({
    ...fake.provider,
    name: "Durandal test subscription",
    auth: {
      oauth: {
        name: "Durandal test subscription",
        isSubscription: true,
        async login(flow: ProviderAuthInteraction): Promise<OAuthCredential> {
          flow.notify({
            type: "device_code",
            userCode: "TEST-CODE",
            verificationUri: "https://example.invalid",
          });
          device.resolve();
          await authorized.promise;
          return {
            type: "oauth",
            access: "test-only",
            refresh: "test-only",
            expires: Date.now() + 3600000,
          };
        },
        async refresh(credential: OAuthCredential): Promise<OAuthCredential> {
          return credential;
        },
        async toAuth(): Promise<{ apiKey: string }> {
          return { apiKey: "test-only" };
        },
      },
    },
  });
  const chat = await openChat(new MemoryStorage(), runtime);
  const terminal = new VirtualTerminal();
  const tui = new TuiAltScreen(terminal);
  tui.start();
  t.after(async (): Promise<void> => {
    tui.stop({ preserveScreen: true });
    await chat.close();
    await runtime.dispose();
  });
  const name = `${providerId}/example`;
  assert.ok(!chat.catalog.includes(name));
  const result = login(tui, runtime, providerId);
  tui.renderNow();
  terminal.input("\r");
  await device.promise;
  tui.renderNow();
  assert.match(tui.getScreenLines().join("\n"), /TEST-CODE/);
  authorized.resolve();
  assert.equal(await result, providerId);
  await chat.refreshModels();
  assert.ok(chat.catalog.includes(name));
  assert.equal((await credentials.read(providerId))?.type, "oauth");
  assert.ok(!tui.hasOverlay());
});

function loginScreen(t: TestContext): {
  tui: TuiAltScreen;
  terminal: VirtualTerminal;
  dialog: LoginDialogComponent;
  frame(): string;
} {
  initTheme();
  const terminal = new VirtualTerminal();
  const tui = new TuiAltScreen(terminal);
  tui.start();
  const dialog = new LoginDialogComponent(tui, "example", (): void => {});
  const overlay = tui.showOverlay(dialog, { width: "100%" });
  t.after((): void => {
    overlay.hide();
    tui.stop({ preserveScreen: true });
  });
  return {
    dialog,
    terminal,
    tui,
    frame(): string {
      tui.renderNow();
      return tui.getScreenLines().map(stripTerminalSequences).join("\n");
    },
  };
}

test("secret login prompts accept typing and paste without displaying the value", async (t: TestContext): Promise<void> => {
  const { tui, dialog, terminal, frame } = loginScreen(t);
  const pending = promptUser(tui, dialog, { type: "secret", message: "Enter test key" });
  assert.match(frame(), /Enter test key/);
  for (const char of "dummyx") terminal.input(char);
  terminal.input("\x7f");
  terminal.input("\x1b[200~-value\x1b[201~");
  assert.match(frame(), /••••••••/);
  assert.doesNotMatch(frame(), /dummy|value/);
  terminal.input("\r");
  assert.equal(await pending, "dummy-value");
  assert.doesNotMatch(frame(), /dummy|value/);
});

test("cancelling a secret discards it and restores the provider dialog", async (t: TestContext): Promise<void> => {
  const { tui, dialog, terminal, frame } = loginScreen(t);
  const prompt = { type: "secret", message: "Enter test key" } as const;
  const cancelled = assert.rejects(promptUser(tui, dialog, prompt), /cancelled/);
  for (const char of "discard") terminal.input(char);
  terminal.input("\x1b");
  await cancelled;
  assert.doesNotMatch(frame(), /discard|Enter test key/);

  const controller = new AbortController();
  const aborted = assert.rejects(
    promptUser(tui, dialog, { ...prompt, signal: controller.signal }),
    /cancelled/,
  );
  controller.abort();
  await aborted;
  assert.doesNotMatch(frame(), /Enter test key/);

  const retry = promptUser(tui, dialog, prompt);
  terminal.input("z");
  terminal.input("\r");
  assert.equal(await retry, "z");
});

test("login choices return provider IDs and normal text prompts still show typed input", async (t: TestContext): Promise<void> => {
  const { tui, dialog, terminal, frame } = loginScreen(t);
  const choice = promptUser(tui, dialog, {
    type: "select",
    message: "Select a region",
    options: [
      { id: "one", label: "East" },
      { id: "two", label: "West" },
    ],
  });
  assert.match(frame(), /Select a region/);
  terminal.input("\x1b[B");
  terminal.input("\r");
  assert.equal(await choice, "two");
  const text = promptUser(tui, dialog, { type: "text", message: "Project?" });
  for (const char of "Atlas") terminal.input(char);
  assert.match(frame(), /Atlas/);
  terminal.input("\r");
  assert.equal(await text, "Atlas");
});
