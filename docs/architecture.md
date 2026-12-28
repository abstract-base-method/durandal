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
3. The [conversation](../src/chat/conversation.ts) streams the reply to the [transcript](../src/ui/transcript.ts). The harness authorizes edited tool arguments, including service details when applicable, then validates the authorization again at [dispatch](../src/hooks/tool-dispatch.ts) using Pi's final validated arguments. See [Hook execution order](hooks.md#hook-execution-order).
4. The [timeline](../src/chat/timeline.ts) records tool arguments, status, output, diagnostics and actual managed service launches. It mirrors child tool activity to the root conversation. Press **Ctrl+O** to inspect calls or open `/agents` to read a child conversation.

### Turn lifecycle

Solid edges follow execution. Dashed edges show concurrent steering, interruption, and transcript updates. Each node links to its source definition.

```mermaid
flowchart TD
    Input["Prompt<br/>message or goal"] --> Queue["TurnQueue.send"]
    Queue -->|when idle| Chat["Chat.send / Chat.goal"]
    Chat --> Turn["TurnRunner.run<br/>ActiveTurn and TurnBudget"]
    Turn --> Active["ChatConversation.activate<br/>ActiveSession"]
    Active --> Submit["Conversation.submit<br/>InputSubmissionDraft → Submission"]

    subgraph Loop[Generation and tool round]
        Request["GenerationTask<br/>PromptRequest / prePrompt<br/>provenance and project guidance"] --> Model["Models.streamSimple<br/>AssistantMessage"]
        Model -->|tool calls| Discovery["ToolRegistration<br/>list / search / use"]
        Discovery -->|list or search result| Result
        Discovery -->|use nested call| PreTool["ToolTask<br/>ToolHookCall / preTool"]
        PreTool --> Decision{"Permissions.check<br/>PermissionDecision"}
        Decision -->|allow| Dispatch["ToolRounds.wait<br/>ToolDispatch.validate / wrap"]
        Dispatch --> Tool["ToolModule.execute"]
        Tool --> Result["ToolExecutionResult<br/>afterTool / postTool for nested calls"]
        Decision -->|deny| Result
        Result -->|next nested call| PreTool
        Result -->|round settled| Request
    end

    Submit --> Request
    Model -->|run settles| Settled["Submission.wait<br/>Conversation.waitForIdle"]
    Settled -->|message| Finish["TurnRunner finally<br/>end budget and apply selection"]
    Settled -->|goal| Steering["GoalSteering<br/>push / take / reviewEvidence"]
    Settled -->|unanswered| Stop
    Queue -.->|active goal steering| Steering
    Steering -.->|while worker active| Submit
    Steering -->|pending steering| Submit
    Steering -->|no pending steering| Review["GoalReviewEvidence → GoalReview<br/>reviewer fork"]
    Review -->|continue or new steering| Submit
    Review -->|complete, no new steering| Finish
    Review -->|blocked or failed| Stop["TurnRunner.abort / catch<br/>abort admitted work"]
    Turn -.->|interrupt, budget exhausted, or failure| Stop
    Stop --> Finish

    Dispatch -.->|beforeTool| Timeline["ToolTimeline and passive entries<br/>Timeline"]
    Tool -.->|instruction or service event| Timeline
    Result -.->|afterTool| Timeline
    Timeline -.->|onToolsChanged| View["Line[] and Transcript"]
    Model -.->|LiveDoc / Chat.stream| View
    Finish -->|history and finishTurn| View

    click Input href "../src/chat/session.ts#L14" "Prompt definition"
    click Queue href "../src/ui/turn-queue.ts#L11" "TurnQueue interface"
    click Chat href "../src/chat/session.ts#L30" "Chat interface"
    click Turn href "../src/chat/turn.ts#L14" "ActiveTurn interface and TurnRunner"
    click Active href "../src/chat/harness.ts#L47" "ActiveSession interface"
    click Submit href "../src/chat/turn.ts#L133" "TurnRunner.submit"
    click Request href "../src/hooks/handlers.ts#L10" "PromptRequest definition"
    click Model href "https://github.com/earendil-works/pi/blob/v1.11.0/packages/ai/src/types.ts#L585" "AssistantMessage interface"
    click Discovery href "../src/tools/index.ts#L194" "Discovery tool registrations"
    click PreTool href "../src/hooks/handlers.ts#L45" "ChatHooks interface"
    click Decision href "../src/hooks/permissions.ts#L11" "PermissionDecision definition"
    click Dispatch href "../src/hooks/tool-dispatch.ts#L16" "ToolDispatch class"
    click Tool href "../src/tools/core/tool.ts#L11" "ToolModule interface"
    click Result href "https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L217" "ToolExecutionResult definition"
    click Settled href "https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L139" "Submission interface"
    click Steering href "../src/chat/goal-steering.ts#L29" "GoalSteering class"
    click Review href "../src/chat/goal.ts#L39" "GoalReview interface"
    click Stop href "../src/chat/turn.ts#L45" "TurnRunner.abort"
    click Finish href "../src/chat/turn.ts#L121" "TurnRunner cleanup"
    click Timeline href "../src/hooks/defaults.ts#L22" "ToolTimeline interface"
    click View href "../src/chat/line.ts#L44" "Line definition"
```

The following contract links also work in diagram renderers with click actions disabled. Pi links use the v1.11.0 source pinned in [package.json](../package.json).

- **Admission** — [`Prompt`](../src/chat/session.ts#L14), [`TurnQueue`](../src/ui/turn-queue.ts#L11), [`Chat`](../src/chat/session.ts#L30),
  [`Turn`](../src/chat/turn.ts#L12), [`ActiveTurn`](../src/chat/turn.ts#L14), [`TurnBudgetLimits`](../src/chat/turn-budget.ts#L1), [`TurnBudget`](../src/chat/turn-budget.ts#L37).
- **Session and settlement** — [`Runtime`](../src/chat/harness.ts#L53), [`ActiveSession`](../src/chat/harness.ts#L47),
  [`Conversation`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L938),
  [`InputSubmissionDraft`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L132),
  [`Submission`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L139),
  [`SettledSubmissionRecord`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L134).
- **Generation** — [`PromptRequest`](../src/hooks/handlers.ts#L10), [`PromptHook`](../src/hooks/handlers.ts#L17), [`ChatHooks`](../src/hooks/handlers.ts#L45),
  [`ProjectInstructions`](../src/chat/project-instructions.ts#L42),
  [`GenerationHooks`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L1114),
  [`HookApi`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L1087),
  [`Models`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/ai/src/models.ts#L268),
  [`AssistantMessage`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/ai/src/types.ts#L585).
- **Tool authorization and execution** — [`Approvals`](../src/hooks/approvals.ts#L5), [`PermissionDecision`](../src/hooks/permissions.ts#L11),
  [`RunBatch`](../src/tools/use/invoke.ts#L10), [`ToolRounds`](../src/hooks/tool-round.ts#L19), [`ToolDispatch`](../src/hooks/tool-dispatch.ts#L16),
  [`ToolModule`](../src/tools/core/tool.ts#L11), [`ToolContext`](../src/tools/core/tool.ts#L9),
  [`ToolHookCall`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L1255),
  [`ToolHooks`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L1262),
  [`ToolRegistration`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L444),
  [`ToolExecutionApi`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L300),
  [`ToolExecutionResult`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/durable/src/harness/types.ts#L217).
- **Goal review** — [`GoalSteering`](../src/chat/goal-steering.ts#L29), [`GoalReviewEvidence`](../src/chat/goal-steering.ts#L14), [`GoalReview`](../src/chat/goal.ts#L39).
- **Timeline and rendering** — [`ToolTimeline`](../src/hooks/defaults.ts#L22), [`Timeline`](../src/chat/timeline.ts#L40), [`ToolLine`](../src/chat/line.ts#L3), [`Line`](../src/chat/line.ts#L44),
  [`Transcript`](../src/ui/transcript.ts#L26),
  [`ToolResultMessage`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/ai/src/types.ts#L637),
  [`Message`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/ai/src/types.ts#L655).

## Coordinate concurrent work

The harness executes tool calls sequentially within each conversation. A [tool round](../src/hooks/tool-round.ts) releases the next wrapper after the previous task reaches terminal settlement, including cancellation of its nested calls. To run independent tasks concurrently, the parent launches each child before it waits for any result. The `maxConcurrentCompletions` setting limits simultaneous model calls. A separate shared turn budget limits total work across the root and its children.

The default [turn budget](../src/chat/turn-budget.ts) allows 128 model attempts, 256 validated tool attempts, 16 child-agent launches, four levels of delegation, eight goal reviews, and 30 minutes of elapsed turn time. Set `[turnBudget]` in trusted configuration or use `ChatOptions.turnBudget` in embedded applications. Exhaustion stops the turn and the next turn starts with a fresh budget. Discovery wrappers and their nested operations consume tool attempts. Pi generation retries and blocking compaction consume model attempts.

Title and goal-label requests share the provider concurrency limit and have a short independent timeout. A label captures the active turn budget when it starts, preserving that association even if its provider request is queued.

Agents share [session grants](hooks.md#session-grants) and a [file writer](../src/tools/core/file-writer.ts). The writer queues `write_file` and `write_content` operations. For a range edit, it reads, transforms, and writes the file before starting the next edit. An earlier edit can still shift line numbers. Assign separate files to agents when possible.

Durandal records child tasks, agent messages and goal feedback with their source. Generation requests present model-generated information as assistant evidence. Compaction preserves the delegated assignment for a child and the genuine goal and steering criteria for goal review. The permission reviewer uses genuine user entries from the root conversation, including goal starts and steering, across compaction. A newly accepted user instruction invalidates outstanding intelligent verdicts.

## Add commands and flags

Define a slash command in `src/commands/` and add it to the [command registry](../src/commands/index.ts). The command owns its description, aliases, argument label, and shortcut. Use `[query]` for an optional argument or `<request>` for a required one. Omitting the label makes dispatch reject arguments. Completion, `/help`, and `--help` read the same definitions.

Declare a CLI flag in the [flag registry](../src/cli/flags.ts). Both `parseArgs` and `--help` read that registry. Apply configuration overrides and fallback values in [parseOptions](../src/cli/parse-options.ts) so an omitted flag leaves configured values intact.

## Extend the runtime

The harness composes `@durandal/tools` and `@durandal/hooks` through their independent package APIs. The [tool registry](../src/tools/index.ts) supplies services to each tool. The [hook registry](../src/hooks/defaults.ts) attaches handlers to generation and tool tasks, and the [model gateway](../src/chat/model-gateway.ts) applies the prompt hook to direct requests. Tool catalog metadata describes managed search startup as part of search authorization. [Project instructions](../src/chat/project-instructions.ts) discover applicable guidance after successful file reads and provide a developer prompt section for each conversation. The [skill catalog](../src/chat/skills.ts) identifies discoverable skills and their manifest paths for prompt-free reading.

Embedded callers can supply `ChatOptions.tools` to replace the built-in catalog. The model sees only the [discovery interface](tools.md#discover-and-use-tools). Its names (`list`, `search`, `use`) are reserved. Catalog tools must allow nested calls; a registration restricted to `callers: ["model"]` is not exposed. `use` dispatches through Pi's `executeTool` rather than calling a registration directly, so each operation gets its own validation, hooks, permission check, and timeline entry.

With the default catalog, `discoverTools` controls only the startup probes for external runtimes, not the model-facing interface. The terminal enables those probes when it opens a chat.
