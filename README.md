<p align="center">
  <img src="durandal.png" width="160" height="160" alt="Durandal logo">
</p>

<h1 align="center">Durandal</h1>

<p align="center">
  <strong>One terminal. A team of coding agents.</strong><br>
  Trace a bug, patch the code, and review every tool call without leaving your terminal.
</p>

## Get started

With Node.js 24+ and npm, run this from your project directory:

```sh
npm install -g https://github.com/abstract-base-method/durandal/releases/latest/download/durandal-npm.tgz
durandal
```

Use `/login` to connect a provider and `/model` to pick a model. Already use Pi? Durandal can reuse your credentials.

> Find the code that handles retries. Show me what happens when the last attempt fails.

- **Jump to code.** Type `$` and part of a filename, then press **Tab** to insert its path.
- **Split the work.** Delegate independent tasks in parallel. Open `/agents` to follow each conversation.
- **Set a finish line.** Use `/goal <request>` to keep working until a reviewer confirms completion or reports a blocker.
- **Control access.** By default, Durandal can read, list and search within the launch directory and ask you questions. Other calls require approval. Inspect calls with **Ctrl+O** or change session rules with `/permissions`.

> [!IMPORTANT]
> Keep `.durandal/` out of version control. It stores conversations and tool results in plain text.

[Install and configure](docs/setup.md) · [Architecture](docs/architecture.md) · [Tools](docs/tools.md) · [Hooks and permissions](docs/hooks.md) · [Development](docs/development.md)
