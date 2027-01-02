# Hooks and permissions

Use permissions to control which tools can run. Use hooks to inspect or change model requests, responses, and tool calls when you embed Durandal. You can configure permissions in `durandal.toml`. Hook handlers run in application code.

## Configure tool access

The default `by-tool` mode allows ordinary file reads, writes, directory creation, listing and searching inside the launch directory. Clocks, timers, questions, subagents and listing containers launched by this session run directly. Runtime-wide listings, stops, other container operations and web calls require approval. See the [permission matrix](permission-matrix.md) for individual cases.

**Mandatory prompts** apply before broad grants or intelligent review. Only the blanket `allow-all` mode bypasses them. Tool and session denials still win.

- External paths, sensitive paths and protected writes require a one-time decision or a session grant for that tool and exact resolved path. Sensitive names include `.env`, `.env.*` except `.env.example`, `.ssh`, `.aws`, `credentials`, `secrets`, `secret`, `id_rsa`, `id_ed25519` and files ending in `.pem`, `.key`, `.p12` or `.pfx`. Matching ignores case and includes descendants. Content searches skip these files. Ordinary listings and name searches can show their names.
- Writes to `AGENTS.md`, `SKILL.md`, `durandal.toml`, `.gitignore` and Git metadata require approval. Git-ignored writes and directory creation are blocked in every mode. Direct approved Git metadata writes are possible even though file reads and directory traversal exclude that metadata.
- External containers require approval for execution, stopping and transfers. Transfers have their own [grant scope](#session-grants).
- Detected credentials in web requests require one-time approval with a redacted preview, even after a session grant. Approval sends the original data. Detection is best effort, and ordinary chat history remains unchanged.

To override individual defaults, add a `[tools]` table to your [configuration](setup.md#configure-durandal) or use `--tool`. The `web_search` authorization covers the managed [SearXNG service](tools.md#search), including startup. The `launch_container` rule governs separate container launch calls.

Durandal loads project guidance and discovers skills automatically. Model-requested reads of `AGENTS.md` and `SKILL.md` use the same rules as other files, including in `ask` mode.

```toml
[tools]
launch_container = "deny"
```

Both `by-tool` and `intelligent` accept the `[tools]` table. Use the exact [tool names](tools.md) with `ask`, `allow-all` (or `allow`), `allow-from-base` or `deny`. Explicit `--permissions by-tool` and `permissions = "by-tool"` use the same built-in defaults as an omitted mode. **Migration** — if you relied on unlisted tools prompting, set those tools to `ask` explicitly. Blocking `launch_container` leaves execution in existing containers separately configurable.

| Mode                | Behavior                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| `ask`               | Prompt unless a new session grant covers the call. Never consult the decision model.           |
| `intelligent`       | Review eligible operations against the user’s objective and constraints. Ask on uncertainty.   |
| `allow-from-base`   | Allow ordinary local paths. Ask on mandatory targets, external paths and calls without a path. |
| `allow-all`         | Allow all available tools unless you denied them for the session.                              |
| `deny-all`          | Disable all tools except `todo` planning.                                                      |
| `by-tool` (default) | Apply the rule for each tool independently.                                                    |

The reserved [`todo` planner](tools.md#todo-plans) needs no permission and cannot be configured in `[tools]`. Delegation still requires `subagent` permission. A tool-specific `allow` or `allow-all` can skip ordinary prompts but cannot override mandatory prompts. Execution checks for Git ignores, links, reserved storage, web destinations and protected services apply in every mode.

Use `/permissions` to change the current mode. You can switch back to `by-tool` only if the session started in that mode. Durandal refreshes the list of available tools when the mode changes.

## Intelligent permissions

Run `durandal --permissions intelligent`, set `permissions = "intelligent"` in your configuration, or use `/permissions intelligent` during a chat. The terminal header shows the decision model used by the active chat provider.

For OpenAI and GitHub Copilot, choose a decision model with **↑** and **↓**, then press **Enter**. Durandal asks even when only one choice is available. **Esc** exits. Durandal remembers the choice for that provider until you start a new session. Other providers use the first available classifier by default.

- **ChatGPT subscription** uses the [Responses API with ChatGPT sign-in](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference). Run `/login openai`, choose **Sign in with ChatGPT**, select an OpenAI chat model with `/model`, then run `/permissions intelligent`. The picker lists models visible to your account that Durandal supports. Reviews count toward your subscription usage. They never fall back to an API key, even if `OPENAI_API_KEY` is set.
- **OpenAI API key** sessions use the [Decisions API](https://developers.openai.com/api/docs/guides/decisions) for reviews. These requests are billed to the API key.
- **GitHub Copilot** lists all decision models Pi reports for your account, across supported classifier APIs.

To skip the picker, set `decisionModel = "openai/gpt-6-luna"` in your configuration or pass `--decision-model openai/gpt-6-luna`. You can also use the model ID alone. The model must be available from the current chat provider. The command-line flag takes precedence.

### Choosing what gets reviewed

Intelligent mode runs clocks, timers, questions, subagent calls and session container listings directly by default. Ordinary project files, web calls and other container operations enter review. Explicit allowances and matching grants skip ordinary review. A tool-specific `ask` in this mode enters eligibility. Top-level `ask` never requests an intelligent decision. Explicit denials take precedence across mode switches. The internal `list`, `search` and `use` wrappers remain available unless `deny-all` is active. Each nested operation gets its own decision.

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

Here an ordinary local read bypasses review. A non-ignored `.env` still requires human approval. Use a named rule with `action = "ask"` to require a human decision on calls that would otherwise go to the reviewer.

Custom tools supplied by an embedding application default to asking, even if their names match built-ins. Configurable eligibility rules apply after mandatory checks and grants. Disabling built-in review rules leaves mandatory checks in force.

### Rule reference

The [example configuration](../durandal.example.toml) lists all default rules. Override a named rule by field, replace an array in full or set `enabled = false`. Set `[intelligent].builtinRules` to false to start from an empty set. Trusted project settings can override eligibility. Only personal settings and `DURANDAL_CONFIG` can change disclosure and redaction.

- Each rule has an `action` of `ask` or `review`. Highest priority wins, with `ask` winning ties. Priority defaults to zero. The fallback `default` is `review`. A review still requires a successful verdict.
- Combine `tools`, `paths`, `arguments` and `facts` with AND. Candidate lists use OR. Omitted conditions impose no restrictions. An indeterminate restriction prompts when it could change the outcome.
- Paths are canonical. Anchor globs at the launch directory, `~/` or `/`. Use `*` and `?` within components and `**` for zero or more components, including hidden entries. By default `ask` globs ignore case and `review` globs respect it. Override with `caseSensitive`.
- `arguments` match validated arguments after hooks, preserving omissions and resolving host paths. Scalars mean equality and arrays mean membership. Operators include `eq`, `ne`, `in`, `notIn`, `exists`, `gt`, `gte`, `lt`, `lte`, `glob` and `regex`. An absent argument matches only `exists = false`. Use nested tables for properties and `any`, `all`, `none` or `count` for arrays. Empty arrays satisfy `none` but fail `any` and `all`. For example, `arguments = { ports = { any = { host = { lt = 1024 } } } }` checks published host ports.
- `facts` describe effective behavior. Common fields include `agent`, `customTool`, `localExecution`, `argumentsModified` and `sensitiveContentDetected`. File operations expose `canonicalPath`, `relativePath` for internal targets, `externalPath`, `sensitivePath`, `protectedPath`, `hiddenPath`, `fileExists`, `fileSize`, `directory`, `overwrite`, `contentBytes`, `recursive` and `depth` where applicable.
- Container facts include `externalContainer`, `container`, `image`, `portsPublished`, `removeOnExit`, `sessionOnly`, `shell` and `transferDirection`. Web operations expose `host`, `protocol`, `effectiveLimit`, `endpoint`, `service` or `disclosure`. Delegation exposes `action` and questions expose `questionCount`.

### What the reviewer sees

The reviewer receives the operation, its resolved facts, requester, launch directory, batch proposals and previous decisions, plus the script for code-mode calls. Later batch entries are proposals until their hooks and checks run. The harness reassesses changed filesystem facts before dispatch. The reviewer receives original user messages, goal starts and steering, assistant exchanges, interactive answers and selected history. Entries survive compaction and reopening until a reset. Earlier objectives provide context. Only genuine user input grants authority. Project and skill instructions can constrain or clarify work.

The default review state budget is 131072 UTF-8 bytes. Recent history is selected within the remaining space. Local results default to metadata. If `skillInstructions` or `subagentMessages` is `none` or `metadata`, Durandal omits text from all aggregate `use` results in review history. Scripts can transform or combine outputs, obscuring their source. Later arguments may still depend on those outputs.

Withholding essential arguments or user requests can require a manual decision. Project guidance may be omitted or summarized according to disclosure settings. Increasing visibility may transmit local data to the provider. Redaction runs locally across reviewer evidence and is best effort. It leaves execution arguments and stored history unchanged.

Each review adds a provider request and may incur charges. Authorization, relevance, proportionality, containment, recoverability and compliance with constraints must each reach `threshold` (default 0.95). ChatGPT estimates confidence in a tool-free request. Native classifiers return probabilities. Approval is valid once and appears as **intelligently approved**. An unavailable model, invalid response, timeout (default 30000 ms), insufficient evidence, stale intent or low score requires manual approval. If no prompt is available the call is blocked.

## Session grants

The approval dialog shows the requesting agent and the effective arguments, with detected outbound web credentials masked. Choose **allow this time** for a single call or **allow for this session** to reuse the displayed scope. For ordinary local paths, press **Tab** to select the exact path, the launch directory or all ordinary paths. Protected and external paths offer only the exact path.

A `web_get` session grant covers one origin (scheme, hostname and effective port). Plain pages and queries sent to a model have separate grants. Cross-origin redirects require a new decision unless covered by their own grant. Detected secrets in redirect URLs and newly downloaded excerpts for a query trigger a one-time prompt. A `web_search` grant covers ordinary searches through the session’s configured or managed service.

A `launch_container` grant covers one image ID, including different commands or ports. Moving a tag to another image requires a new decision. A first-pull grant binds to the actual launched image when available. Execution and stopping each have their own grant per container ID. An execution grant covers any command in that container. The managed SearXNG service stays reserved for search and cleanup.

A transfer grant covers one direction, container ID, canonical host path and exact container path. If a tree includes sensitive descendants or would install protected files, Durandal lists those paths and asks once for that tree before upload or installation. This check repeats even with a transfer grant. Declining an extraction at this stage discards the private staged copy.

When a response requests several tools, Durandal checks each call after `preTool` edits and collects the required decisions in order before execution. Each session decision applies immediately to the remaining calls. For example, allowing `write_file` for one path skips further prompts for that same resolved path. Denying the tool for the session blocks pending writes to any path without another prompt.

Grants apply to one tool and all agents in the active session. A policy denial or session denial overrides an allowance. Entering `ask` clears positive grants and invalidates queued approvals. Denials stay in effect. Press **Esc** to deny one call, or select **deny tool for this session** when available.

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
