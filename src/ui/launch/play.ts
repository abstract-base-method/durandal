import { isKeyRelease, matchesKey, type TuiAltScreen } from "@earendil-works/pi-tui";
import { launchFrame } from "./frame.ts";

const duration = 2000;

export async function playLaunch(tui: TuiAltScreen): Promise<"continue" | "quit"> {
  const done = Promise.withResolvers<"continue" | "quit">();
  const start = performance.now();
  tui.setLayoutRoot({
    render: (width: number): string[] =>
      launchFrame(width, tui.terminal.rows, (performance.now() - start) / duration),
    invalidate(): void {},
  });
  const removeListener = tui.addInputListener((data: string): { consume: true } => {
    if (!isKeyRelease(data)) {
      if (matchesKey(data, "ctrl+c") || matchesKey(data, "ctrl+d")) done.resolve("quit");
      else if (matchesKey(data, "escape") || matchesKey(data, "enter")) done.resolve("continue");
    }
    return { consume: true };
  });
  const timer = setTimeout((): void => done.resolve("continue"), duration);
  const frames = setInterval((): void => tui.requestRender(), 40);
  try {
    return await done.promise;
  } finally {
    clearTimeout(timer);
    clearInterval(frames);
    removeListener();
    tui.setLayoutRoot(undefined);
  }
}
