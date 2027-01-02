# Tool reference

The model sees `todo` alongside `list`, `search`, and `use`. Durandal keeps the full catalog out of the prompt. Use the underlying names below (except `todo`) in the `[tools]` table to [configure permissions](hooks.md#configure-tool-access). Press **Ctrl+O** to inspect arguments and results in the terminal.

## Discover and use tools

- `list` takes `{}` and returns the names currently available to the agent. This excludes denied tools and unavailable container runtimes.
- `search` takes `{"query":"read file"}` and returns matching names, descriptions, and schemas. An exact name returns just that tool. Otherwise `limit` defaults to 3 (range 1–10).
- `use` takes either `calls` or `code`. There is no need to search first if you already know the signature.

For example, pass this to `use` to make two calls in one round trip:

```json
{
  "calls": [
    { "name": "list_directory", "args": { "path": "src" } },
    { "name": "read_file", "args": { "path": "README.md" } }
  ]
}
```

`calls` accepts 1–64 entries. Omitted `args` means `{}`. One call returns its output directly. Multiple calls return a JSON array in request order, with `name`, `output` when available, and `error` on failure. A failed or denied call does not cancel later entries. If the array would exceed 50 KiB, large entries get a preview and `truncated: true`. Use a script instead when a later step depends on a previous result.

### Code mode

Pass `code` as the body of an async JavaScript function. For example, to return the names of only the TypeScript files without sending the directory listing to the model:

```json
{
  "code": "const items = JSON.parse(await tools.list_directory({path: 'src'})); return items.filter(x => x.path.endsWith('.ts')).map(x => x.path);"
}
```

`await tools.name(args)` returns text for built-in tools and throws on failure. Only explicit output (`return`, `text(value)`, or console output) and uncaught errors go back to the model. The local timeline still records the calls and their results. Scripts run in a fresh QuickJS worker without Node or network APIs, with a 64 MiB VM heap, a 60-second deadline, and up to 64 tool calls. The deadline pauses while the script is idle waiting for a question or a permission prompt in the same round. Take as long as you need to answer, approve, or deny. Await all operations before returning.

Durandal collects approvals for all calls submitted together before any of them run. This includes multiple `use` requests in one model response. In code mode, issue independent calls together with `Promise.all` to review them together. If the script waits for a tool result before issuing more calls, Durandal reviews those calls when the script submits them.

Approved tools run sequentially in request order, even with `Promise.all`. Earlier effects remain if a later operation fails or the user cancels during execution. `deny-all` disables all three entry points.

## Todo plans

The model can call `todo` directly in every permission mode. Each conversation has its own plan, saved with the session. Planning never grants access to another tool. Use [`/todo` and `/subagents`](commands.md#tasks-and-agents) to inspect the plan and worker chats.

For example, this `set` call creates a group with two independent tasks and a follow-up that depends on both:

```json
{
  "action": "set",
  "tasks": [
    { "id": "docs", "task": "Document the CLI" },
    { "id": "usage", "parent": "docs", "task": "Update usage examples in README.md" },
    { "id": "flags", "parent": "docs", "task": "Check the flags in docs/setup.md" },
    { "id": "review", "task": "Review both edits", "dependsOn": ["docs"] }
  ]
}
```

- `set` replaces the plan; an empty array clears it. Use unique IDs and reference them with `parent` and `dependsOn`. Groups inherit their children's progress and pass their prerequisites down. Missing references, cycles and inconsistent statuses leave the previous plan intact.
- `{"action":"list"}` shows each task's status and `blockedBy` IDs, plus the `ready` list of pending, unblocked leaves. In this example, `usage` and `flags` are ready.
- `{"action":"update","id":"usage","status":"done"}` changes a leaf's status. Leaves default to `pending` and can only move to `in_progress` or `done` when prerequisites are done. Omit status on groups.
- `{"action":"delegate","id":"flags"}` sends the ready leaf's task text to `subagent`, subject to normal permissions. Make that text self-contained. The child uses the current model unless you supply a `model` ID from the same provider. By default the call waits for the answer. To run independent tasks concurrently, set `background: true` on each delegation and use `subagent` with `action: "wait"` and `to` set to each returned agent ID. Successful delegation leaves the task `in_progress` until the parent reviews the work and updates it.

## Files and directories

Use an absolute `path` or a path relative to the launch directory. Git-ignored files and directories are excluded from reads, writes and directory creation. Traversal includes hidden entries, excludes Git metadata and ignored paths, and skips nested symlinks. Content searches omit [sensitive files](hooks.md#configure-tool-access) before scanning them.

| Tool               | Required arguments                        | Behavior                                                                                                                    |
| ------------------ | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `list_directory`   | `path`                                    | List relative paths, entry types, octal permissions, and sizes in bytes.                                                    |
| `search_directory` | `path`, `target`, `pattern`               | Match a regular expression against entry names (`name`) or lines of text (`content`). Content matches include line numbers. |
| `read_file`        | `path`                                    | Read a complete UTF-8 file.                                                                                                 |
| `read_content`     | `path`, `startLine`, `endLine`            | Read a range of lines, including their line endings.                                                                        |
| `create_directory` | `path`                                    | Create a directory. Set `recursive` to `true` to create missing parents or accept an existing directory.                    |
| `write_file`       | `path`, `content`                         | Create or replace a UTF-8 file. The parent directory must exist.                                                            |
| `write_content`    | `path`, `startLine`, `endLine`, `content` | Replace a range of lines using the file's newline style. An empty string deletes the range.                                 |

By default, `list_directory` and `search_directory` inspect direct children. Set `recursive` to `true` to traverse the tree, or set `maxDepth` to limit traversal. Direct children have depth `1`. Search uses ripgrep when available and falls back to JavaScript regular expressions.

File reads and writes are capped at 1 MiB, and range reads may scan up to 16 MiB. Directory traversal permits up to 4,096 children per directory, 20,000 entries, 32 levels, and 30 seconds. Searches permit up to 1,000 matches and 16 MiB of scanned file data. Directory and search results must fit within 4 MiB of serialized output. The JavaScript fallback runs regex matching in a worker with a 100 ms match timeout. Operations exceeding a limit report an error.

File writes stage changes privately and install them atomically, preserving ordinary file modes and ownership. Regular file reads and writes require a single hard link, and they validate the parent directory and file identity before accessing the contents. Built-in file tools reserve `.durandal` paths for live session storage. Portable pathname operations still have a narrow race window if another process can replace directories or filenames concurrently.

Line numbers start at `1`. Both endpoints are inclusive. Reversed or out-of-bounds ranges fail. For example, the following `read_content` arguments select three lines:

```json
{
  "path": "src/chat/session.ts",
  "startLine": 1,
  "endLine": 3
}
```

## Clock and timers

- `get_time` takes `{}` and returns the current date and time as a UTC ISO timestamp (`utc`), a local date and time (`local`), and the host's `timeZone`.
- `start_timer` takes `{"name":"build"}` and starts a stopwatch. Names are case-sensitive, trimmed, and must be unique among running timers.
- `list_timers` takes `{}` and returns the running timers in start order.
- `stop_timer` takes `{"name":"build"}` and returns the final reading, freeing the name for reuse.

Each timer reading includes `name`, `startedAt` (UTC), and `elapsedMs`. Timers only measure elapsed time; they do not trigger alerts. They live in memory for the current session and are discarded on `/new` or exit.

## Web

Both tools ask for [permission](hooks.md#configure-tool-access) by default and share the [web domain rules](setup.md#web-access). Page grants are per origin, with separate grants for model queries. Durandal checks each redirect destination and asks before sending detected credentials. Treat search snippets, page text and answers about pages as untrusted data.

### Search

`web_search` requires a `query`. It returns a JSON array of unique results in server order, each with `url`, `title`, `snippet` and an optional `publishedDate`. The optional `limit` applies after filtering and defaults to 5 (range 1–20).

```json
{ "name": "web_search", "args": { "query": "SearXNG releases", "freshness": "week", "limit": 3 } }
```

Set `freshness` to `hour`, `day`, `week`, `month` (30 days) or `year` (365 days). Durandal checks publication dates locally and excludes missing, invalid and future dates when you request a cutoff. It treats dates without a time zone as UTC. If no results qualify, it also checks SearXNG's news category with the same cutoff. Omit `freshness` to include undated results.

Durandal prefers the configured SearXNG server. Otherwise, search is available when startup detects Docker or Podman. Authorization for `web_search` includes starting the managed search service, and Durandal records each launch in the timeline. The service uses a [pinned SearXNG image](https://github.com/searxng/searxng/pkgs/container/searxng/1848170228?tag=2026.12.26-34c191342) and a dynamically assigned port on `127.0.0.1`. Durandal checks the container's identity and configuration before reusing it or stopping it with `durandal clean`. The service has no host directory mounts.

### Read or query a page

`web_get` accepts a public HTTP(S) URL. With just `url`, the caller receives the text directly. HTML pages become readable text with links. Durandal does not execute page scripts. Add `query` to make a separate request to the calling agent's current model. That request includes the question, final URL and page excerpt. It has no tools or chat history. The caller receives the answer alone. The extra model call can incur provider charges.

```json
{ "name": "web_get", "args": { "url": "https://docs.searxng.org/dev/search_api.html" } }
```

```json
{
  "name": "web_get",
  "args": {
    "url": "https://docs.searxng.org/dev/search_api.html",
    "query": "Which output formats are supported?"
  }
}
```

GET accepts text, JSON and XML responses up to 2 MiB. Both modes use at most the first 48 KiB of extracted text and mark truncation. Durandal follows up to five redirects, checks each destination and rejects URLs containing credentials or resolving to nonpublic addresses.

## Interactive questions

`question` accepts a nonempty `questions` array. Each item requires a `question` and a `type`. Use `text`, `number`, or `boolean` for a single value. Use `multi-choice` for one selection or `multi-select` for several. Only choice types accept an `options` array. Supply distinct labels and omit **Other**. Durandal adds that option automatically.

The tool returns answers in request order. If the user cancels, it returns `{"cancelled":true}`. If the application has no interactive prompt, the call fails.

## Child agents

Use the `action` argument of `subagent` to delegate work or exchange messages. Task workers use the same agent IDs, direct messages and broadcasts as other agents. Task groups in the terminal do not change message routing. A child uses its parent's model unless you specify a `model` from the same provider.

| Action      | Additional arguments     | Result                                                                                     |
| ----------- | ------------------------ | ------------------------------------------------------------------------------------------ |
| `list`      | None                     | Return the caller's ID, active agents with assigned todo IDs, provider, and model IDs.     |
| `spawn`     | `task`, optional `model` | Start a child and wait for its answer.                                                     |
| `launch`    | `task`, optional `model` | Start a child and return its ID without waiting.                                           |
| `wait`      | `to`                     | Return the answer from a child the caller launched.                                        |
| `direct`    | `to`, `message`          | Send a message to one active agent. An unknown or inactive recipient causes an error.      |
| `broadcast` | `message`                | Send a message to active siblings and descendants in the same group. Return recipient IDs. |

To run two reviews concurrently, call `launch` twice, then call `wait` with each returned ID. Two `spawn` calls run in sequence. See [Coordinate concurrent work](architecture.md#coordinate-concurrent-work).

## Containers

Durandal checks for Docker, then Podman, at startup. If neither runtime is available, the model cannot call container tools. Durandal skips this check when policy disables all container tools and web search is disabled or uses a configured server. Both `/new` and `/clear` reuse the tools discovered at launch. Restart Durandal with container access enabled to run discovery again.

| Tool                      | Required arguments            | Behavior                                                                                                               |
| ------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `list_containers`         | None                          | List running containers launched by this session. Options include `all` and `included_stopped`.                        |
| `launch_container`        | `image`                       | Start a detached container and return its ID. Optionally set `name`, `command`, `workdir`, `ports`, or `removeOnExit`. |
| `exec_container`          | `container`, `command`        | Start a new process and return combined output and exit status. Optionally set `workdir` and `timeoutSeconds`.         |
| `copy_to_container`       | `container`, `path`, `target` | Copy a host file or directory tree to an absolute path in the container.                                               |
| `extract_container_files` | `container`, `source`, `path` | Copy a file or directory tree to a host path. The host destination parent must exist.                                  |
| `stop_container`          | `container`                   | Stop a container by name or ID. Containers with `removeOnExit` are deleted when they stop.                             |

In intelligent mode, listing containers is reviewable for either scope. The table describes the default by-tool policy. Both `list_containers` flags default to `false`. The `all` flag selects the entire runtime. The `included_stopped` flag expands the selected scope to all statuses.

| `all` | `included_stopped` | Containers shown                            | Default permission |
| ----- | ------------------ | ------------------------------------------- | ------------------ |
| false | false              | Running containers launched by this session | Allow              |
| false | true               | All containers launched by this session     | Allow              |
| true  | false              | Running containers across the runtime       | Ask                |
| true  | true               | All containers across the runtime           | Ask                |

A session grant for `all: true` covers both status choices. Stopping even a session-owned container requires approval by default. See [permission scopes](hooks.md#session-grants) for launch, execution, stop and transfer grants.

Pass `command` as a string for `/bin/sh -c` or an array for an executable and literal arguments. Use an absolute `workdir` inside the container. A timeout stops the client's wait. The process may continue running.

Durandal does not mount host volumes. Use `copy_to_container` and `extract_container_files` with running or stopped containers. Copies follow the active permission policy, ask by default, and can overwrite files. For directory extraction, choose a new host path. Durandal stages the tree and checks every entry before publishing it. A link, special file, Git-ignored host path, Git metadata or Durandal session directory causes the entire transfer to fail. It does not inspect ignore rules inside the container.

Published ports bind to `127.0.0.1`. Extract any files you need before stopping a container with `removeOnExit` enabled.

## Register a tool

Define a [ToolModule](../src/tools/core/tool.ts) in its own directory under `src/tools/`. Declare the name, description, parameter schema, and execution function. Type the function as `ToolExecutor<typeof schema, Service>` to derive its arguments from the schema, as in [write_file](../src/tools/write-file/index.ts). Register the module and its service in [src/tools/index.ts](../src/tools/index.ts). The adapter converts the returned string into a text result for the harness.
