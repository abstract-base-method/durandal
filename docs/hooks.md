# Hooks and permissions

Use permissions to control which tools can run. Use hooks to inspect or change model requests, responses, and tool calls when you embed Durandal. You can configure permissions in `durandal.toml`. Hook handlers run in application code.

## Configure tool access

By default, Durandal allows `read_file`, `write_file`, `read_content`, `write_content`, `list_directory`, `search_directory` and `create_directory` when the resolved path is inside the launch directory. It allows `get_time`, `start_timer`, `list_timers`, `stop_timer`, `question` and `subagent` without a separate approval. It also allows listing and stopping containers launched by this session. Listing containers across the runtime with `all: true` requires approval. A session grant covers both running-only listings and listings that include stopped containers. Other container operations, external paths and web access require approval.

The default `write_file` rule also permits overwriting ignored files and Git metadata such as `.git/config` inside the launch directory. Use `--permissions ask` to review writes before granting access.

To override individual defaults, add a `[tools]` table to your [configuration](setup.md#configure-durandal) or use `--tool`. The `web_search` authorization covers the managed [SearXNG service](tools.md#search), including startup. The `launch_container` rule governs separate container launch calls.

Durandal reads `AGENTS.md` and discovers skills automatically. Built-in file and range reads of canonical project `AGENTS.md` paths or cataloged `SKILL.md` paths skip approval prompts outside intelligent mode whenever the corresponding read tool is enabled. Explicit tool denials still apply to model-requested tool calls.

```toml
[tools]
launch_container = "deny"
```

`by-tool` and `intelligent` accept the `[tools]` table. Use the exact [tool names](tools.md) and one of `ask`, `allow-all` (or `allow`), `allow-from-base`, or `deny`. Setting `permissions = "by-tool"` or `--permissions by-tool` explicitly makes unlisted tools default to `ask`. Blocking `launch_container` does not prevent `exec_container` from running commands in existing containers.

| Mode                | Behavior                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `ask`               | Request approval unless a session grant covers the call.                                                           |
| `intelligent`       | Review eligible operations against the user’s objective and constraints. Ask on uncertainty.                       |
| `allow-from-base`   | Allow calls with a resolved `path` inside the launch directory. Ask for external paths and calls without a `path`. |
| `allow-all`         | Allow all available tools unless you denied them for the session.                                                  |
| `deny-all`          | Disable all tools except `todo` planning.                                                                          |
| `by-tool` (default) | Apply the rule for each tool independently.                                                                        |

The reserved [`todo` planner](tools.md#todo-plans) needs no permission and cannot be configured in `[tools]`. Delegation still requires `subagent` permission. These rules apply to every catalog tool, including container copies. For example, set `copy_to_container = "allow-all"` to allow uploads without prompting. In intelligent mode the default rules ask about transfers involving external containers, sensitive files or external host paths. Git ignore and file-type checks still apply to allowed transfers.

Use `/permissions` to change the current mode. You can switch back to `by-tool` only if the session started in that mode. Durandal refreshes the list of available tools when the mode changes.

## Intelligent permissions

Run `durandal --permissions intelligent`, set `permissions = "intelligent"` in your configuration, or use `/permissions intelligent` during a chat. The terminal header shows the decision model used by the active chat provider.

For OpenAI and GitHub Copilot, choose a decision model with **↑** and **↓**, then press **Enter**. Durandal asks even when only one choice is available. **Esc** exits. Durandal remembers the choice for that provider until you start a new session. Other providers use the first available classifier by default.

- **ChatGPT subscription** uses the [Responses API with ChatGPT sign-in](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference). Run `/login openai`, choose **Sign in with ChatGPT**, select an OpenAI chat model with `/model`, then run `/permissions intelligent`. The picker lists models visible to your account that Durandal supports. Reviews count toward your subscription usage. They never fall back to an API key, even if `OPENAI_API_KEY` is set.
- **OpenAI API key** sessions use the [Decisions API](https://developers.openai.com/api/docs/guides/decisions) for reviews. These requests are billed to the API key.
- **GitHub Copilot** lists all decision models Pi reports for your account, across supported classifier APIs.

To skip the picker, set `decisionModel = "openai/gpt-6-luna"` in your configuration or pass `--decision-model openai/gpt-6-luna`. You can also use the model ID alone. The model must be available from the current chat provider. The command-line flag takes precedence.

### Choosing what gets reviewed

Intelligent mode applies to the whole session. Explicit denials take precedence across mode switches. Explicit allowances, local paths covered by `allow-from-base` and matching session grants bypass the reviewer. The normal built-in allowances of `by-tool` do not carry over. Every other operation enters eligibility, including tools set to `ask` and paths outside an `allow-from-base` grant. The internal `list`, `search` and `use` wrappers remain available unless `deny-all` is active. Each nested operation gets its own decision.

```toml
permissions = "intelligent"

[tools]
get_time = "allow"
read_file = "allow-from-base"
exec_container = "deny"

[intelligent.rules.deep-search]
tools = ["list_directory", "search_directory"]
facts = { depth = { gt = 5 } }
action = "ask"
```

Here even a local `.env` read bypasses review because of the explicit read grant. Omit that grant to keep the sensitive-file rule in force. To require human approval for a tool, use a named rule with `action = "ask"`.

By default, the harness asks about custom tools, external host paths, sensitive file targets, writes to protected instructions or configuration, actions on external containers and detected sensitive outbound web data. Other calls can go to the reviewer, including recursive searches, content searches, hidden files, delegation, container launches and web access. Path rules check the resolved target of the call. They cannot screen every descendant of a directory traversal, archive or copy. Existing execution safeguards still apply.

### Rule reference

The [example configuration](../durandal.example.toml) lists all default rules. Override a named rule by field, replace an array in full or set `enabled = false`. Set `[intelligent].builtinRules` to false to start from an empty set. Trusted project settings can override eligibility. Only personal settings and `DURANDAL_CONFIG` can change disclosure and redaction.

- Each rule has an `action` of `ask` or `review`. Highest priority wins, with `ask` winning ties. Priority defaults to zero. The fallback `default` is `review`. A review still requires a successful verdict.
- Combine `tools`, `paths`, `arguments` and `facts` with AND. Candidate lists use OR. Omitted conditions impose no restrictions. An indeterminate restriction prompts when it could change the outcome.
- Paths are canonical. Anchor globs at the launch directory, `~/` or `/`. Use `*` and `?` within components and `**` for zero or more components, including hidden entries. By default `ask` globs ignore case and `review` globs respect it. Override with `caseSensitive`.
- `arguments` match validated arguments after hooks, preserving omissions and resolving host paths. Scalars mean equality and arrays mean membership. Operators include `eq`, `ne`, `in`, `notIn`, `exists`, `gt`, `gte`, `lt`, `lte`, `glob` and `regex`. An absent argument matches only `exists = false`. Use nested tables for properties and `any`, `all`, `none` or `count` for arrays. Empty arrays satisfy `none` but fail `any` and `all`. For example, `arguments = { ports = { any = { host = { lt = 1024 } } } }` checks published host ports.
- `facts` describe effective behavior. Common fields include `agent`, `customTool`, `localExecution`, `argumentsModified` and `sensitiveContentDetected`. File operations expose `canonicalPath`, `relativePath` for internal targets, `externalPath`, `hiddenPath`, `fileExists`, `fileSize`, `directory`, `overwrite`, `contentBytes`, `recursive` and `depth` where applicable.
- Container facts include `externalContainer`, `container`, `image`, `portsPublished`, `removeOnExit`, `sessionOnly`, `shell` and `transferDirection`. Web operations expose `host`, `protocol`, `effectiveLimit`, `endpoint`, `service` or `disclosure`. Delegation exposes `action` and questions expose `questionCount`.

### What the reviewer sees

The reviewer receives the operation, its resolved facts, requester, launch directory, batch proposals and previous decisions, plus the script for code-mode calls. Later batch entries are proposals until their hooks and checks run. The harness reassesses changed filesystem facts before dispatch. The reviewer receives original user messages, goal starts and steering, assistant exchanges, interactive answers and selected history. Entries survive compaction and reopening until a reset. Earlier objectives provide context. Only genuine user input grants authority. Project and skill instructions can constrain or clarify work.

The default review state budget is 131072 UTF-8 bytes. Recent history is selected within the remaining space. Local results default to metadata. If `skillInstructions` or `subagentMessages` is `none` or `metadata`, Durandal omits text from all aggregate `use` results in review history. Scripts can transform or combine outputs, obscuring their source. Later arguments may still depend on those outputs.

Withholding essential arguments or instructions prompts the user. Increasing visibility may transmit local data to the provider. Redaction runs locally across reviewer evidence and is best effort. It leaves execution arguments and stored history unchanged.

Each review adds a provider request and may incur charges. Authorization, relevance, proportionality, containment, recoverability and compliance with constraints must each reach `threshold` (default 0.95). ChatGPT estimates confidence in a tool-free request. Native classifiers return probabilities. Approval is valid once and appears as **intelligently approved**. An unavailable model, invalid response, timeout (default 30000 ms), insufficient evidence, stale intent or low score requires manual approval. If no prompt is available the call is blocked.

## Session grants

The approval dialog shows the requesting agent and the arguments the tool would receive. Choose **allow this time** for a single call or **allow for this session** to reuse the decision. For ordinary calls with a `path`, press **Tab** to select the exact path, the launch directory and its contents, or all paths. Container transfers offer one-time or tool-wide session grants across all containers and paths.

A session grant for `launch_container` covers one image ID. If a tag moves to a new image, Durandal asks again. For an image pulled on first launch, Durandal records the image ID from the launched container when available. A session grant for `exec_container` covers only the selected container ID. For containers launched outside the session, the execution prompt offers only one-time approval or denial. The managed SearXNG service is reserved for search and cleanup, even under `allow-all`.

When a response requests several tools, Durandal checks each call after `preTool` edits and collects the required decisions in order before execution. Each session decision applies immediately to the remaining calls. For example, allowing `write_file` for one path skips further prompts for that same resolved path. Denying the tool for the session blocks pending writes to any path without another prompt.

Grants apply to one tool and all agents in the active session. A policy denial or session denial overrides an allowance. Switching to `ask` retains explicit grants and invalidates pending automatic policy approvals. Press **Esc** to deny one call, or select **deny tool for this session** to disable the tool.

`/clear` keeps the current mode, grants, and denials. `/new` restores the permission mode from launch and discards session grants and denials.

Durandal resolves the top-level `path` before it displays a prompt. It checks the path again before execution and blocks the call if the resolved path has changed. For a container copy the prompt shows the host path, container and container path.

## Hook execution order

The [hook registry](../src/hooks/defaults.ts) installs optional handlers from `ChatOptions.hooks` alongside the permission and timeline hooks. `preCompletion` sees the model's `todo`, `list`, `search`, and `use` requests. `preTool`, approval prompts, and `postTool` apply to the underlying calls, not the discovery wrappers. For example, a script that reads two files produces two `read_file` calls. The diagram shows the sequence for one such call.

```mermaid
sequenceDiagram
    participant H as Harness
    participant C as Custom hooks
    participant M as Model provider
    participant P as Permissions
    participant U as User
    participant T as Tool
    H->>C: prePrompt
    H->>M: Send request
    loop Streamed snapshots
        M-->>H: Partial response
        H->>C: preCompletion (partial)
    end
    M-->>H: Completed response
    H->>C: preCompletion (final)
    H->>C: preTool
    C-->>H: Final arguments
    H->>P: Check policy and session grants
    opt Intelligent mode and no session decision
        P->>M: Review risk and user intent
        M-->>P: Return six probabilities
    end
    opt User approval still required
        P->>U: Show resolved arguments
        U-->>P: Approve or deny
    end
    alt Allowed
        P-->>H: Resolved arguments
        H->>T: Execute
        T-->>H: Result
        H->>C: postTool
    else Denied
        P-->>H: Block call
    end
```

| Handler             | When it runs                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| `prePrompt`         | Before generation, direct completion and permission-review requests.                              |
| `preCompletion`     | For each streamed partial and final generation message, and for final direct completion messages. |
| `beforeToolAttempt` | Before tool preparation, including discovery wrappers.                                            |
| `preTool`           | Before the permission check, which evaluates the final edited arguments.                          |
| `postTool`          | After execution, with the effective call and its result.                                          |

The prompt request's `purpose.kind` identifies `generation`, `direct` or `permission-review`. Generation supplies Pi's task-bound `HookApi`. Direct completions and classifier calls supply an undefined API argument and a context carrying their cancellation signal. A direct request includes session titles, goal labels, page queries and Pi's compaction summaries. Permission reviews require the exact evidence and questions for automatic approval.

The [stream wrapper](../src/hooks/completion-stream.ts) clones partial events so handlers can edit snapshots without modifying the provider's buffer. The final message is separate. To apply a transformation to both displayed and stored text, handle both phases. The event argument is available only during the partial phase.

For handler signatures, see [ChatHooks](../src/hooks/handlers.ts). The [permission hook](../src/hooks/permissions.ts) remains active without custom handlers. If a call requires approval and no prompt is available, Durandal blocks the call.
