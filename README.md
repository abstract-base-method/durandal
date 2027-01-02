<p align="center">
  <img src="durandal.png" width="160" height="160" alt="Durandal logo">
</p>

<h1 align="center">Durandal</h1>

<p align="center">
  <strong>One terminal. A team of coding agents.</strong><br>
  Trace bugs, edit code, and review tool calls from your terminal.
</p>

## Get started

Install with Node.js 24+ and npm, or choose [another install method](docs/setup.md#install-durandal).

```sh
npm install -g https://github.com/abstract-base-method/durandal/releases/latest/download/durandal-npm.tgz
```

> [!IMPORTANT]
> Durandal automatically discovers project `AGENTS.md` instructions and local Agent Skills. Review a project's configuration before enabling `--trust-project` to load it. Keep `.durandal/` out of version control because it stores chats and tool results in plain text.

1. Run `durandal` in your project directory.
2. Use `/login` to connect a provider, or reuse your Pi credentials.
3. Pick a model with `/model`, then try a prompt:

   > Find the retry logic. What happens when the last attempt fails?

## Work in a chat

- **Reference a file.** Type `$` and part of its name, then press **Tab** to insert the path.
- **Use a [skill](docs/commands.md#agent-skills).** Type `/skills` and press **Tab** to complete a name, or request one directly, e.g. `/skill code-review Check the latest changes`.
- **Delegate tasks.** Ask agents to work in parallel. Open `/agents` to follow their chats.
- **[Search the web](docs/tools.md#web).** Ask for recent results or an answer from a specific URL. Use a configured SearXNG server or let Durandal start one with Docker or Podman.
- **Set a goal.** Use `/goal <request>` to keep working until a reviewer confirms completion, reports a blocker, or reaches the goal review limit.
- **Review tool calls.** Press **Ctrl+O** to inspect calls. Use `/permissions` to change access for this session.

By default, Durandal can work with ordinary project files, use clocks and timers, ask questions, delegate to subagents and list session containers. It asks before accessing sensitive or external paths, changing protected files, using the web or running other container operations. See [permissions](docs/hooks.md) and the [scenario matrix](docs/permission-matrix.md).

[Setup](docs/setup.md) · [Commands and shortcuts](docs/commands.md) · [Permissions and hooks](docs/hooks.md) · [Tools](docs/tools.md)

[Architecture](docs/architecture.md) · [Development](docs/development.md) · [Security review](SECURITY.md)
