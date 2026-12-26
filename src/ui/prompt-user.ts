import type { AuthPrompt } from "@earendil-works/pi-ai";
import {
  ExtensionSelectorComponent,
  type LoginDialogComponent,
} from "@earendil-works/pi-coding-agent";
import type { TuiAltScreen } from "@earendil-works/pi-tui";
import { secretInput } from "./secret-input.ts";

type Selection = Extract<AuthPrompt, { type: "select" }>;
type Option = Selection["options"][number];

function selector(
  { message, options }: Selection,
  submit: (value: string) => void,
  cancel: () => void,
): ExtensionSelectorComponent {
  return new ExtensionSelectorComponent(
    message,
    options.map((option: Option): string => option.label),
    (label: string): void => {
      const choice = options.find((option: Option): boolean => option.label === label);
      if (choice) submit(choice.id);
    },
    cancel,
  );
}

export async function promptUser(
  tui: TuiAltScreen,
  dialog: LoginDialogComponent,
  prompt: AuthPrompt,
): Promise<string> {
  const signal = prompt.signal ? AbortSignal.any([dialog.signal, prompt.signal]) : dialog.signal;
  signal.throwIfAborted();
  using cleanup = new DisposableStack();
  const answer = Promise.withResolvers<string>();
  const cancel = (): void => answer.reject(new Error("Login cancelled"));
  signal.addEventListener("abort", cancel, { once: true });
  cleanup.defer((): void => signal.removeEventListener("abort", cancel));

  if (prompt.type === "text" || prompt.type === "manual_code") {
    const input =
      prompt.type === "manual_code"
        ? dialog.showManualInput(prompt.message)
        : dialog.showPrompt(prompt.message, prompt.placeholder);
    return await Promise.race([input, answer.promise]);
  }

  const view =
    prompt.type === "secret"
      ? secretInput(prompt, answer.resolve, cancel)
      : selector(prompt, answer.resolve, cancel);
  if (view instanceof ExtensionSelectorComponent) cleanup.defer((): void => view.dispose());
  const overlay = tui.showOverlay(view, { width: "100%" });
  cleanup.defer((): void => overlay.hide());
  return await answer.promise;
}
