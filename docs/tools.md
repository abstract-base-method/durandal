# Tool reference

The model calls tools by name. Use these names in the `[tools]` table to [configure permissions](hooks.md#configure-tool-access). Press **Ctrl+O** to inspect arguments and results in the terminal.

## Files and directories

Use an absolute `path` or a path relative to the directory where you started Durandal. File reads exclude Git-ignored paths. Directory traversal includes hidden entries, excludes Git metadata and ignored paths, and does not follow nested symlinks.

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

Line numbers start at `1`. Both endpoints are inclusive. Reversed or out-of-bounds ranges fail. For example, the following `read_content` arguments select three lines:

```json
{
  "path": "src/chat/session.ts",
  "startLine": 1,
  "endLine": 3
}
```

## Interactive questions

`question` accepts a nonempty `questions` array. Each item requires a `question` and a `type`. Use `text`, `number`, or `boolean` for a single value. Use `multi-choice` for one selection or `multi-select` for several. Only choice types accept an `options` array. Supply distinct labels and omit **Other**. Durandal adds that option automatically.

The tool returns answers in request order. If the user cancels, it returns `{"cancelled":true}`. If the application has no interactive prompt, the call fails.

## Child agents

Use the `action` argument of `subagent` to delegate work or exchange messages. A child uses its parent's model unless you specify a `model` from the same provider.

| Action      | Additional arguments     | Result                                                                                     |
| ----------- | ------------------------ | ------------------------------------------------------------------------------------------ |
| `list`      | None                     | Return the caller's ID, active agents, provider, and available model IDs.                  |
| `spawn`     | `task`, optional `model` | Start a child and wait for its answer.                                                     |
| `launch`    | `task`, optional `model` | Start a child and return its ID without waiting.                                           |
| `wait`      | `to`                     | Return the answer from a child the caller launched.                                        |
| `direct`    | `to`, `message`          | Send a message to one active agent. An unknown or inactive recipient causes an error.      |
| `broadcast` | `message`                | Send a message to active siblings and descendants in the same group. Return recipient IDs. |

To run two reviews concurrently, call `launch` twice, then call `wait` with each returned ID. Two `spawn` calls run in sequence. See [Coordinate concurrent work](architecture.md#coordinate-concurrent-work).

## Containers

Durandal checks for Docker, then Podman, at startup. If neither runtime is available, the model cannot call container tools. If policy disables all container tools at startup, Durandal skips discovery. Both `/new` and `/clear` reuse the tools discovered at launch. Restart Durandal with container access enabled to run discovery again.

| Tool                      | Required arguments            | Behavior                                                                                                                         |
| ------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `list_containers`         | None                          | List running containers. Set `all` to `true` to include stopped containers.                                                      |
| `launch_container`        | `image`                       | Start a detached container and return its ID. Optionally set `name`, `command`, `workdir`, `mounts`, `ports`, or `removeOnExit`. |
| `exec_container`          | `container`, `command`        | Start a new process and return combined output and exit status. Optionally set `workdir` and `timeoutSeconds`.                   |
| `extract_container_files` | `container`, `source`, `path` | Copy an absolute container path to the host. The destination parent must exist. Existing files may be overwritten.               |
| `stop_container`          | `container`                   | Stop a container by name or ID. Containers with `removeOnExit` are deleted when they stop.                                       |

Pass `command` as a string for `/bin/sh -c` or an array for an executable and literal arguments. Use an absolute `workdir` inside the container. A timeout stops the client's wait. The process may continue running.

Bind mounts use a host `source` and an absolute container `target`. Mounts are read-only unless you set `readOnly` to `false`. Published ports bind to `127.0.0.1`. Extract any files you need before stopping a container with `removeOnExit` enabled.

## Register a tool

Define a [ToolModule](../src/tools/core/tool.ts) in its own directory under `src/tools/`. Declare the name, description, parameter schema, and execution function. Derive the argument type from the schema with `Static<typeof schema>`. Register the module and its service in [src/tools/index.ts](../src/tools/index.ts). The adapter converts the returned string into a text result for the harness.
