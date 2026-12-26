# Durandal commands

Use slash commands inside a chat. Use [command-line options](#command-line-options) in your shell when you start Durandal.

## Slash commands

Type `/` at the start of a prompt to see available commands. Keep typing to narrow the list, use **↑** and **↓** to highlight a command, then press **Enter** to run it or **Tab** to complete its name and add an argument.

Square brackets mark optional arguments. In a picker, press **Enter** to confirm or **Esc** to cancel.

| Command               | What it does                                                                                                                                        | During a turn |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `/login [query]`      | Connect a provider or subscription. The query filters the sign-in options.                                                                          | No            |
| `/model [query]`      | Open the model picker, optionally filtered by the query. Switching models keeps the chat history.                                                   | Yes           |
| `/effort [level]`     | Choose a reasoning level or set one directly, such as `/effort high`. Available levels depend on the model.                                         | Yes           |
| `/permissions [mode]` | Choose a [tool access mode](hooks.md#configure-tool-access) or set one directly, such as `/permissions ask`. This affects only the current session. | Yes           |
| `/goal <request>`     | Work on a request until a reviewer confirms completion or reports a blocker. With no request, leave `/goal ` in the editor for you to finish.       | Yes           |
| `/agents`             | Browse the agent tree and read child conversations. Press **←** to return to the main chat.                                                         | Yes           |
| `/new`                | Start a new session with a generated name. Keep the model and effort, restore launch permissions, and drop session grants.                          | No            |
| `/clear`              | Reset the active context without changing the session name or permissions.                                                                          | No            |
| `/help`               | Show commands and shortcuts.                                                                                                                        | No            |
| `/quit`               | Exit and print the resume command if the session was saved.                                                                                         | No            |

### While Durandal is working

Model and effort changes take effect on the next turn. New prompts and goals wait in the queue. For example, while Durandal investigates a bug, you can queue a follow-up with a concrete completion check:

```text
/goal Fix the retry bug and add a regression test that checks the final error message.
```

Press **Esc** in the main chat to interrupt the current turn. This also cancels queued prompts and goals. Press **↑** to recall them for editing or resubmission.

### Terminal notifications

Ghostty, iTerm2 and other terminals that support OSC 9 can notify you when a question or tool approval opens and when the last queued turn completes successfully. A batch of questions sends one notification. Notifications never include chat text or tool arguments. Your terminal and OS control whether alerts appear, including when the window has focus.

Use `--no-notifications` or set `notifications = false` in `durandal.toml` to silence these alerts. Terminals such as Rex can also display program status (OSC 7501) while Durandal works, waits for input or finishes. This is detected separately; set `PI_PROGRAM_STATUS=0` to disable it.

### Keyboard shortcuts

- **Ctrl+M** opens the model picker. **Ctrl+T** opens the effort picker.
- **Ctrl+O** inspects tool calls. Use **↑** and **↓** to move between calls and **Esc** to return to the chat.
- **Alt+Enter** inserts a line break. **Ctrl+G** opens the prompt in an external editor.
- Type `$` followed by part of a filename and press **Tab** to insert the selected path.

## Command-line options

Run `durandal` from your project directory. For example, to open a named session and ask before tool calls:

```sh
durandal --session retry-fix --permissions ask
```

| Option                                 | What it does                                                                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `-h`, `--help`                         | Print usage and available settings.                                                                                              |
| `--list`                               | List available models.                                                                                                           |
| `-m`, `--model <provider/id>`          | Start with a model from `durandal --list`.                                                                                       |
| `-s`, `--session <name>`               | Start or resume a named session.                                                                                                 |
| `--decision-model <provider/id>`       | Set the review model for [intelligent permissions](hooks.md#intelligent-permissions) and skip the picker.                        |
| `--permissions <mode>`                 | Set the launch permission mode. The default is `by-tool`.                                                                        |
| `--tool <name>=<rule>`                 | Set a rule for one tool in `by-tool` mode. Repeat for additional tools. See [tool access rules](hooks.md#configure-tool-access). |
| `--max-concurrent-completions <count>` | Limit simultaneous model calls. Use a positive integer (default `10`).                                                           |
| `--theme <name>`                       | Select a built-in or custom theme.                                                                                               |
| `--launch-logo`, `--no-launch-logo`    | Show or skip the launch animation.                                                                                               |
| `--[no-]notifications`                 | Enable or disable desktop notifications through the terminal (default on).                                                       |

Command-line options override [configuration files and environment settings](setup.md#configure-durandal).
