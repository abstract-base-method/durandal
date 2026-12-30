# Durandal commands

Use [slash commands](#slash-commands) and [shortcuts](#keyboard-shortcuts) in a chat. Pass [command-line options](#command-line-options) to `durandal` in your shell.

## Slash commands

Type `/` at the start of a prompt, then type to filter. Use **↑** and **↓** to select a command. Press **Enter** to run it or **Tab** to complete its name before adding an argument.

Brackets mark optional arguments. In a picker, press **Enter** to confirm or **Esc** to cancel.

| Command                 | Action                                                                                                           | During a turn? |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------- |
| `/login [query]`        | Connect a provider or subscription. Use the query to filter sign-in options.                                     | No             |
| `/model [query]`        | Pick a model without losing chat history. Use the query to filter models.                                        | Yes            |
| `/effort [level]`       | Pick a reasoning level or set it directly, e.g. `/effort high`. Levels vary by model.                            | Yes            |
| `/permissions [mode]`   | Pick a [tool access mode](hooks.md#configure-tool-access) or set it for this session, e.g. `/permissions ask`.   | Yes            |
| `/theme [name]`         | Pick a [theme](setup.md#appearance) or set it directly, e.g. `/theme eldritch`. Changes apply immediately.       | Yes            |
| `/goal <request>`       | Work until a reviewer confirms completion, reports a blocker, or reaches the turn's limits.                      | Yes            |
| `/skill`, `/skills`     | Browse [Agent Skills](#agent-skills) or type `/skill <name> [request]` to ask for a specific one.                | Yes            |
| `/agents`, `/subagents` | Browse agents and their chats, grouped by assigned tasks.                                                        | Yes            |
| `/todo`                 | Browse the [task hierarchy](#tasks-and-agents), dependencies, and assigned agents.                               | Yes            |
| `/new`                  | Start a new session. Keep the model and effort, restore launch permissions, and drop session grants and denials. | No             |
| `/clear`                | Reset the active context. Keep the session name and permissions.                                                 | No             |
| `/help`                 | Show commands and shortcuts.                                                                                     | No             |
| `/quit`, `/exit`        | Exit and print the resume command for a saved session.                                                           | No             |

### Tasks and agents

When a [todo plan](tools.md#todo-plans) is active, the right fifth of the session shows its top-level tasks. Each row counts immediate children and live agents across the branch. A worker that finishes no longer counts as live, even while its work awaits review. The panel hides when work is complete or the terminal is narrower than 60 columns.

Open `/todo` to browse the full tree, including nested plans made by task workers. Select a task to see its ID, blockers and assigned agents. Use `/subagents` (or `/agents`) to inspect their chats. Group rows show the owning agent's chat. Both views use **↑** for parent, **↓** for first child, **→** for next peer (wrapping), and **←** or **Esc** to return to the timeline.

### Agent Skills

A skill is a directory containing a `SKILL.md` file with YAML frontmatter and Markdown instructions. For example, save this as `.agents/skills/code-review/SKILL.md` in the directory where you launch Durandal:

```text
---
name: code-review
description: Review a patch for regressions and missing tests. Use when asked for a code review.
---

Start with the changed behavior. Report each finding with the file, line, and a concrete failing case.
```

Restart Durandal and type `/skill` or `/skills` anywhere in a prompt to see registered skills. Add a space and part of a name to filter. Use **↑** and **↓** to select a skill, **Tab** to complete its name without sending, or **Esc** to dismiss suggestions. For example, type `/skill code`, press **Tab**, then finish the request: `/skill code-review Check the retry logic`.

Pressing **Enter** on `/skills` alone still opens the skill picker. Agents can also choose a skill when a normal request matches its description.

Durandal automatically scans `.agents/skills/<name>/SKILL.md` in the project and `~/.agents/skills/<name>/SKILL.md` at startup. A valid project skill wins over a personal skill with the same name. Use the [Agent Skills format](https://agentskills.io/specification). The name must match the directory, and the description should say when to use the skill. Durandal skips invalid or unreadable entries, Git-ignored paths, symlinks, and frontmatter that does not fit in the first 64 KiB.

Skill discovery examines at most 4,096 directory entries and 256 skill candidates per scope, with a 30-second deadline.

The model receives each discovered skill's name, description, and absolute path. When file tools are enabled, the agent can read a cataloged `SKILL.md` on demand without an approval prompt outside intelligent mode, including personal skills outside the project. It resolves relative references such as `references/checklist.md` from the skill directory. Referenced resources and other tool operations follow [normal permissions](hooks.md#configure-tool-access). The experimental `allowed-tools` field grants no permissions, and Durandal never runs bundled scripts automatically.

### While Durandal is working

Model and effort changes apply on the next turn. During an ordinary turn, new prompts and goals wait in the queue. For example, while Durandal investigates a bug, queue a fix:

```text
/goal Fix the retry bug and add a regression test for the final error message.
```

Typing `/goal` alone leaves the command in the editor for you to finish.

During a goal, the header shows **Goal active** and a short summary from the selected model. Send a plain message to steer the work, even during review. The reviewer checks the updated work before marking the goal complete. Another `/goal` queues a separate goal.

**Goal complete** stays in the header until the next turn. Each goal keeps its own outline in the transcript, including steering messages, tool calls and review feedback.

**Esc** in the main chat interrupts the current turn **and cancels queued prompts and goals**. Press **↑** to recall and edit them.

### Inspect tool calls

Tool calls appear as they run. When the turn ends, the timeline replaces them with a summary showing the call count and total turn duration. Click the summary to show the calls, then click a call to inspect its arguments and result. Click the summary again to hide the calls. Starting a new turn collapses all open summaries.

### Keyboard shortcuts

| Keys                                 | Action                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------- |
| **Ctrl+M**                           | Choose a model.                                                         |
| **Ctrl+T**                           | Choose a reasoning level.                                               |
| **Ctrl+O**                           | Inspect tool calls. Move with **↑** and **↓**. Press **Esc** to return. |
| **Alt+Enter**                        | Insert a line break.                                                    |
| **Ctrl+G**                           | Open the prompt in an external editor.                                  |
| `$` + partial filename, then **Tab** | Insert the selected path.                                               |
| `/skill` or `/skills`, then **Tab**  | Complete the skill name at the cursor. Use **↑** and **↓** to select.   |

### Terminal notifications

Terminals that support OSC 9, including Ghostty and iTerm2, can alert you when:

- Durandal needs an answer or tool approval. A batch of questions sends one alert.
- The last queued turn finishes successfully.

Alerts omit chat text and tool arguments. Your terminal and OS decide when to show them, including while the window has focus. Disable alerts with `--no-notifications` or `notifications = false` in `durandal.toml`.

Some terminals, such as Rex, also show whether Durandal is working, waiting for input, or done (OSC 7501). Set `PI_PROGRAM_STATUS=0` to disable this status separately.

## Command-line options

Run `durandal clean` to stop and remove Durandal's shared [SearXNG container](tools.md#search) on Docker or Podman. This command leaves configured servers and unrelated containers running. It works without a chat session or model credentials.

Run `durandal` from your project directory. For example, start or resume `retry-fix` with manual approval:

```sh
durandal --session retry-fix --permissions ask
```

Flags override [configuration files and environment settings](setup.md#configure-durandal).

| Option                                  | Action                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `-h`, `--help`                          | Print usage and settings.                                                                                     |
| `--list`                                | List available models.                                                                                        |
| `-m`, `--model <provider/id>`           | Start with a model from `durandal --list`.                                                                    |
| `-s`, `--session <name>`                | Start or resume a named session.                                                                              |
| `--permissions <mode>`                  | Set the launch permission mode (default: `by-tool`).                                                          |
| `--trust-project`                       | Load project configuration, including permission rules and custom palettes.                                   |
| `--tool <name>=<rule>`                  | Set a [tool rule](hooks.md#configure-tool-access) in `by-tool` or `intelligent` mode. Repeat for other tools. |
| `--decision-model <provider/id>`        | Skip the picker and set the review model for [intelligent permissions](hooks.md#intelligent-permissions).     |
| `--max-concurrent-completions <count>`  | Limit simultaneous model calls. Use a positive integer (default: `10`).                                       |
| `--theme <name>`                        | Select a built-in or custom theme. The default is `marathon`.                                                 |
| `--launch-logo`, `--no-launch-logo`     | Show or skip the launch animation.                                                                            |
| `--notifications`, `--no-notifications` | Enable or disable terminal notifications (default: on).                                                       |
