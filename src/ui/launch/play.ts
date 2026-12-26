import { isKeyRelease, matchesKey, type TuiAltScreen } from "@earendil-works/pi-tui";
import { launchFrame } from "./frame.ts";

const duration = 2000;

export async function playLaunch(
  tui: TuiAltScreen,
  initialize: (signal: AbortSignal) => Promise<void>,
  showLogo: boolean = true,
): Promise<"continue" | "quit"> {
  const animation = Promise.withResolvers<void>();
  const controller = new AbortController();
  const start = performance.now();
  let ready = false;
  if (showLogo)
    tui.setLayoutRoot({
      render: (width: number): string[] =>
        launchFrame(width, tui.terminal.rows, (performance.now() - start) / duration, ready),
      invalidate(): void {},
    });
  const removeListener = tui.addInputListener((data: string): { consume: true } => {
    if (!isKeyRelease(data)) {
      if (matchesKey(data, "ctrl+c") || matchesKey(data, "ctrl+d")) {
        controller.abort();
        animation.resolve();
      } else if (matchesKey(data, "escape") || matchesKey(data, "enter")) animation.resolve();
    }
    return { consume: true };
  });
  const timer = showLogo ? setTimeout(animation.resolve, duration) : undefined;
  const frames = showLogo ? setInterval((): void => tui.requestRender(), 40) : undefined;
  try {
    // Skipping the animation must never skip tool registration.
    await initialize(controller.signal);
    ready = true;
    if (showLogo) await animation.promise;
    return controller.signal.aborted ? "quit" : "continue";
  } catch (error) {
    if (controller.signal.aborted) return "quit";
    throw error;
  } finally {
    clearTimeout(timer);
    clearInterval(frames);
    removeListener();
    if (showLogo) tui.setLayoutRoot(undefined);
  }
}
