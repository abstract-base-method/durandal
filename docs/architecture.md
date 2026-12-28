# Session architecture

Durandal opens a root conversation for each chat. The terminal interacts with the session through [Chat](../src/chat/session.ts). The [harness](../src/chat/harness.ts) connects the model provider, storage, tools, and hooks. Child agents run in separate conversations within the same harness.

```mermaid
flowchart TD
    UI[Terminal] --> Queue[Turn queue]
    Queue --> Chat[Chat session]
    Chat --> Runner[Turn runner]
    Runner --> Root[Root conversation]
    subgraph Harness[Session harness]
        Root --> Runtime[Generation and tool tasks]
        Children[Child conversations] --> Runtime
        Runtime <--> Storage[(Session storage)]
        Runtime --> Hooks[Hook registrations]
        Runtime --> Tools[Tool registry]
        Tools -->|subagent| Agents[Agent manager]
        Agents --> Children
    end
    Runtime <-->|Requests and streamed replies| Provider[Model provider]
    Hooks --> Timeline[Session timeline]
    Timeline --> UI
```

## Follow a turn

1. The [input handler](../src/ui/bind-input.ts) passes the editor contents to [submit](../src/ui/submit.ts). It dispatches [slash commands](commands.md#slash-commands) through the [command registry](../src/commands/index.ts) and sends prompts to the [turn queue](../src/ui/turn-queue.ts).
2. The queue calls `Chat`. The [turn runner](../src/chat/turn.ts) submits the prompt and handles cancellation and goal reviews.
3. The [conversation](../src/chat/conversation.ts) streams the reply to the [transcript](../src/ui/transcript.ts). If the model requests a tool, the harness checks permissions after any argument edits. See [Hook execution order](hooks.md#hook-execution-order).
4. The [timeline](../src/chat/timeline.ts) records tool arguments, status, output, and diagnostics. It mirrors child tool activity to the root conversation. Press **Ctrl+O** to inspect calls or open `/agents` to read a child conversation.

## Coordinate concurrent work

The harness executes tool calls sequentially within each conversation. To run independent tasks concurrently, the parent launches each child before it waits for any result. The `maxConcurrentCompletions` setting limits simultaneous model calls, not the number of tool calls in a conversation.

Agents share [session grants](hooks.md#session-grants) and a [file writer](../src/tools/core/file-writer.ts). The writer queues `write_file` and `write_content` operations. For a range edit, it reads, transforms, and writes the file before starting the next edit. An earlier edit can still shift line numbers. Assign separate files to agents when possible.

## Add commands and flags

Define a slash command in `src/commands/` and add it to the [command registry](../src/commands/index.ts). The command owns its description, aliases, argument label, and shortcut. Use `[query]` for an optional argument or `<request>` for a required one. Omitting the label makes dispatch reject arguments. Completion, `/help`, and `--help` read the same definitions.

Declare a CLI flag in the [flag registry](../src/cli/flags.ts). Both `parseArgs` and `--help` read that registry. Apply configuration overrides and fallback values in [parseOptions](../src/cli/parse-options.ts) so an omitted flag leaves configured values intact.

## Extend the runtime

The harness composes `@durandal/tools` and `@durandal/hooks`. Neither workspace imports the other. The [tool registry](../src/tools/index.ts) supplies services to each tool. The [hook registry](../src/hooks/defaults.ts) attaches handlers to generation and tool tasks.

Embedded callers can supply `ChatOptions.tools` to replace the built-in catalog. The model sees only the [discovery interface](tools.md#discover-and-use-tools). Its names (`list`, `search`, `use`) are reserved. Catalog tools must allow nested calls; a registration restricted to `callers: ["model"]` is not exposed. `use` dispatches through Pi's `executeTool` rather than calling a registration directly, so each operation gets its own validation, hooks, permission check, and timeline entry.

With the default catalog, `discoverTools` controls only the startup probes for external runtimes, not the model-facing interface. The terminal enables those probes when it opens a chat.
