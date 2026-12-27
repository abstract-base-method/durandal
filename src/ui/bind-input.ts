import { isKeyRelease, matchesKey, type TuiAltScreen } from "@earendil-works/pi-tui";
import { editPrompt } from "./edit-prompt.ts";
import type { Screen } from "./screen.ts";
import { skillCompletion } from "./skill-completion.ts";
import { type Actions, settings, submit } from "./submit.ts";

export function bindInput(tui: TuiAltScreen, screen: Screen, actions: Actions): () => void {
  const { editor } = screen.composer;
  const { files } = screen;
  function updateCompletions(): void {
    if (screen.picker) files.clear();
    else files.update(editor);
    screen.skillCompletion =
      screen.picker || files.active ? undefined : skillCompletion(editor, actions.skills);
  }

  function selectFile(data: string, enter: boolean): boolean {
    if (matchesKey(data, "escape")) files.dismiss();
    else if (matchesKey(data, "tab")) files.complete(editor);
    else if (!screen.canSelectFile) return false;
    else if (matchesKey(data, "up")) files.move(-1);
    else if (matchesKey(data, "down")) files.move(1);
    else if (enter) files.complete(editor);
    else return false;
    return true;
  }

  editor.afterInput = updateCompletions;
  editor.onChange = (text: string): void => {
    const { picker } = screen;
    picker?.filter(text);
    if (picker?.options.kind === "theme") actions.previewTheme(picker.selected);
    screen.commands.filter(picker ? "" : text, Boolean(screen.turn));
    updateCompletions();
  };
  editor.onSubmit = (text: string): void => submit(screen, actions, text);

  const removeListener = tui.addInputListener((data: string): { consume: true } | undefined => {
    if (isKeyRelease(data) || tui.hasOverlay() || data.startsWith("\x1b[<")) return;
    const quit = matchesKey(data, "ctrl+c") || matchesKey(data, "ctrl+d");
    const { picker, commands, agents } = screen;
    if (agents && matchesKey(data, "left")) {
      screen.hideAgents();
      return { consume: true };
    }
    const { transcript, scroll } = agents ?? screen;
    if (!picker && !quit && (matchesKey(data, "ctrl+o") || transcript.selected)) {
      if (
        transcript.selected &&
        (matchesKey(data, "escape") || matchesKey(data, "ctrl+o") || matchesKey(data, "enter"))
      ) {
        transcript.selected = 0;
        tui.scrollToBottom();
      } else if (matchesKey(data, "up") || matchesKey(data, "down") || matchesKey(data, "ctrl+o")) {
        transcript.select(matchesKey(data, "down") ? 1 : -1);
        tui.renderNow();
        if (transcript.selected) scroll.scrollTo(transcript.selectedRow, { disableFollow: true });
      } else if (matchesKey(data, "pageUp") || matchesKey(data, "pageDown")) return;
      tui.requestRender();
      return { consume: true };
    }
    if (agents) {
      if (matchesKey(data, "escape") || quit) screen.hideAgents();
      else if (matchesKey(data, "up")) agents.move("up");
      else if (matchesKey(data, "down")) agents.move("down");
      else if (matchesKey(data, "right")) agents.move("right");
      else if (matchesKey(data, "pageUp") || matchesKey(data, "pageDown")) return;
      return { consume: true };
    }
    if (!picker && matchesKey(data, "ctrl+g")) {
      editPrompt(tui, editor).catch(actions.warn);
      return { consume: true };
    }
    if (!picker && matchesKey(data, "alt+enter")) {
      editor.insertTextAtCursor("\n");
      tui.requestRender();
      return { consume: true };
    }
    const enter = matchesKey(data, "enter");
    // Legacy terminals encode both Enter and Ctrl+M as CR. Only reuse an empty submit.
    const modelKey = matchesKey(data, "ctrl+m") && (!enter || !editor.getText());
    if (!picker && (modelKey || matchesKey(data, "ctrl+t"))) {
      settings(screen, actions, modelKey ? "model" : "effort");
      tui.requestRender();
      return { consume: true };
    }
    if (!picker && files.active && !quit && selectFile(data, enter)) {
      tui.requestRender();
      return { consume: true };
    }
    const inline = screen.skillCompletion;
    if (!picker && inline && !quit) {
      if (matchesKey(data, "escape")) screen.skillCompletion = undefined;
      else if (matchesKey(data, "tab")) {
        if (inline.picker.selected) {
          inline.complete();
          screen.skillCompletion = undefined;
        }
      } else if (matchesKey(data, "up")) inline.picker.move(-1);
      else if (matchesKey(data, "down")) inline.picker.move(1);
      else return;
      tui.requestRender();
      return { consume: true };
    }
    if (!picker && commands.selected && !quit && !matchesKey(data, "escape")) {
      if (matchesKey(data, "enter")) {
        editor.setText(commands.selected);
        return;
      }
      if (matchesKey(data, "tab")) editor.setText(commands.selected);
      else if (matchesKey(data, "up")) commands.move(-1);
      else if (matchesKey(data, "down")) commands.move(1);
      else return;
      tui.requestRender();
      return { consume: true };
    }
    if (quit || matchesKey(data, "escape")) {
      if (picker) screen.clearInput();
      else if (screen.turn) actions.abort();
      else if (editor.getText()) screen.clearInput();
      else if (quit) actions.quit();
      else screen.help = false;
    } else if (picker && (enter || (picker.options.kind === "skill" && matchesKey(data, "tab")))) {
      const name = picker.selected;
      if (name) {
        screen.clearInput();
        if (picker.options.kind === "skill") editor.setText(`/skill ${name} `);
        else actions.choose(picker.options.kind, name);
      }
    } else if (picker && matchesKey(data, "up")) picker.move(-1);
    else if (picker && matchesKey(data, "down")) picker.move(1);
    else return;
    // A closed picker ends the preview, including when saving the selection failed.
    if (picker?.options.kind === "theme") actions.previewTheme(screen.picker?.selected);
    tui.requestRender();
    return { consume: true };
  });

  return (): void => {
    removeListener();
    editor.afterInput = undefined;
    delete editor.onSubmit;
    delete editor.onChange;
    screen.skillCompletion = undefined;
    files.clear();
  };
}
