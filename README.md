<p align="center">
  <img src="durandal.png" width="160" height="160" alt="Durandal logo">
</p>

<h1 align="center">Durandal</h1>

<p align="center">
  <strong>A full-screen AI coding assistant for your terminal.</strong><br>
  Explore code, edit files, and delegate tasks to agents.
</p>

## Quick start

With **Node.js 24+** and **npm**, run these commands in your terminal.

```sh
git clone https://github.com/abstract-base-method/durandal.git
cd durandal
npm ci
npm run chat
```

**Using Nix?** Run `nix run .` from the cloned repository with flakes enabled.

## Your first chat

1. **Connect a provider** with `/login`. Skip this if you already use Pi credentials.
2. **Choose a model** with `/model`. Use the arrow keys and press <kbd>Enter</kbd>.
3. **Send your first prompt** with <kbd>Enter</kbd>.

   > Trace a prompt from the moment I press Enter to the first streamed reply. Which files should I read first?

Durandal asks before each tool call by default. Review the request, then approve or deny it.

| In chat                        | Action                                                                 |
| ------------------------------ | ---------------------------------------------------------------------- |
| `$filename`                    | Find a file and insert its path with <kbd>Tab</kbd>                    |
| <kbd>Ctrl</kbd> + <kbd>O</kbd> | Inspect tool calls and results                                         |
| <kbd>Esc</kbd>                 | Interrupt a reply                                                      |
| `/goal <request>`              | Keep working until a reviewer confirms completion or reports a blocker |
| `/agents`                      | Browse the agent tree and read individual chats                        |
| `/permissions`                 | Change tool permissions for this session                               |
| `/help`                        | Show commands and shortcuts                                            |
| `/quit`                        | Exit and print the command to resume your chat                         |

## Use Durandal in your own project

Run `npm run build` in the Durandal repository. Copy `dist/durandal` to a directory
on your `PATH`, then run `durandal` from your project directory.

See [durandal.example.toml](durandal.example.toml) for themes, model defaults,
and tool permissions.

> [!IMPORTANT]
> Keep `.durandal/` out of version control. It stores conversations and tool results in plain text.

## Follow a prompt through the code

1. [Keyboard input](src/ui/bind-input.ts) passes the editor contents to
   [submit](src/ui/submit.ts), which handles slash commands and sends prompts to the
   [turn queue](src/ui/turn-queue.ts).
2. The queue calls [Chat](src/chat/session.ts). The [turn runner](src/chat/turn.ts)
   submits each prompt and handles cancellation and goal reviews.
3. The [conversation](src/chat/conversation.ts) streams the reply to the
   [transcript](src/ui/transcript.ts). The [harness](src/chat/harness.ts) connects
   tools and hooks. Permissions apply after `preTool` edits the arguments.

Each conversation runs tool calls in order. The `subagent` tool's `spawn` action waits
for one child to finish. To run children concurrently, use `launch` for each task,
then `wait` for each returned ID. The agents in a session share a [file writer](src/tools/file-writer.ts)
that keeps each read and edit together.

Run `npm run check`, `npm test`, and `npm run build` from the repository root.
The tests use local providers and temporary projects, so you can run them without an API key.
