# Hooks and permissions

Use permissions to control which tools can run. Use hooks to inspect or change model requests, responses, and tool calls when you embed Durandal. You can configure permissions in `durandal.toml`. Hook handlers run in application code.

## Configure tool access

By default, Durandal allows `read_file`, `read_content`, `list_directory` and `search_directory` when the resolved path is inside the launch directory. It allows `question` without a separate approval. External reads, writes, directory creation, subagent calls, web access and all container tools require approval.

To override individual defaults, add a `[tools]` table to your [configuration](setup.md#configure-durandal) or use `--tool`. For example, these rules block container launches including the [local SearXNG service](tools.md#search). If you configure an external search server, you can enable `web_search` independently.

```toml
[tools]
launch_container = "deny"
web_search = "deny"
```

Only `by-tool` reads the `[tools]` table. Use the exact [tool names](tools.md) and one of `ask`, `allow-all` (or `allow`), `allow-from-base`, `intelligent`, or `deny`. Setting `permissions = "by-tool"` or `--permissions by-tool` explicitly makes unlisted tools default to `ask`. Blocking `launch_container` does not prevent `exec_container` from running commands in existing containers.

| Mode                | Behavior                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `ask`               | Request approval unless a session grant covers the call.                                                           |
| `intelligent`       | Let the session provider's decision model approve low-risk calls. Ask for other calls.                             |
| `allow-from-base`   | Allow calls with a resolved `path` inside the launch directory. Ask for external paths and calls without a `path`. |
| `allow-all`         | Allow all available tools unless you denied them for the session.                                                  |
| `deny-all`          | Disable all tools.                                                                                                 |
| `by-tool` (default) | Apply the rule for each tool independently.                                                                        |

These rules apply to every tool, including container copies. For example, set `copy_to_container = "allow-all"` to allow uploads without prompting and `extract_container_files = "intelligent"` to review downloads with the decision model. Neither setting bypasses Git ignore or file-type checks.

Use `/permissions` to change the current mode. You can switch back to `by-tool` only if the session started in that mode. Durandal refreshes the list of available tools when the mode changes.

## Intelligent permissions

Run `durandal --permissions intelligent`, set `permissions = "intelligent"` in your configuration, or use `/permissions intelligent` during a chat. The terminal header shows the decision model used by the active chat provider.

For OpenAI and GitHub Copilot, choose a decision model with **↑** and **↓**, then press **Enter**. Durandal asks even when only one choice is available. **Esc** exits. Durandal remembers the choice for that provider until you start a new session. Other providers use the first available classifier by default.

- **ChatGPT subscription** uses the [Responses API with ChatGPT sign-in](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference). Run `/login openai`, choose **Sign in with ChatGPT**, select an OpenAI chat model with `/model`, then run `/permissions intelligent`. The picker lists models visible to your account that Durandal supports. Reviews count toward your subscription usage. They never fall back to an API key, even if `OPENAI_API_KEY` is set.
- **OpenAI API key** sessions use the [Decisions API](https://developers.openai.com/api/docs/guides/decisions) for reviews. These requests are billed to the API key.
- **GitHub Copilot** lists all decision models Pi reports for your account, across supported classifier APIs.

To skip the picker, set `decisionModel = "openai/gpt-6-luna"` in your configuration or pass `--decision-model openai/gpt-6-luna`. You can also use the model ID alone. The model must be available from the current chat provider. The command-line flag takes precedence.

For calls subject to intelligent review, session grants and denials apply first. For each remaining call, including a child agent's call, Durandal sends the decision model the active chat's user requests, launch directory, requesting agent ID, tool description and resolved arguments. This adds a provider request and may incur charges.

Each of the three checks must score at least 0.95 for the call to run automatically. ChatGPT models estimate their confidence in a separate request without tools. Native classifiers return probabilities.

- The security risk is low.
- The risk to machine stability and data is low.
- The call and its side effects align with the user's current intent.

The timeline marks that call **intelligently approved** using your theme's `green` color. The approval applies once. A lower score on any check opens the usual approval dialog. A model can misjudge risk, so use `ask` when you need to review each action yourself.

Durandal exits with an error if the provider has no available decision model, a decision request fails, or the response is invalid. This also applies when switching modes or providers. To resume with manual approval, run `durandal --session <name> --permissions ask`.

## Session grants

The approval dialog shows the requesting agent and the arguments the tool would receive. Choose **allow this time** for a single call or **allow for this session** to reuse the decision. For calls with a `path`, press **Tab** to select the exact path, the launch directory and its contents, or all paths. The launch directory option appears only for local targets.

When a response requests several tools, Durandal checks each call after `preTool` edits and collects the required decisions in order before execution. Each session decision applies immediately to the remaining calls. For example, allowing `write_file` for one path skips further prompts for that same resolved path. Denying the tool for the session blocks pending writes to any path without another prompt.

Grants apply to one tool and all agents in the active session. A grant for `read_file` does not authorize `write_file`. A policy denial or session denial overrides an allowance. Switching to `ask` does not clear existing grants. Press **Esc** to deny one call, or select **deny tool for this session** to disable the tool.

`/clear` keeps the current mode, grants, and denials. `/new` restores the permission mode from launch and discards session grants and denials.

Durandal resolves the top-level `path` before it displays a prompt. It checks the path again before execution and blocks the call if the resolved path has changed. For a container copy the prompt shows the host path, container and container path.

## Hook execution order

The [hook registry](../src/hooks/defaults.ts) installs optional handlers from `ChatOptions.hooks` alongside the permission and timeline hooks. `preCompletion` sees the model's `list`, `search`, and `use` requests. `preTool`, approval prompts, and `postTool` apply to the underlying calls, not the discovery wrappers. For example, a script that reads two files produces two `read_file` calls. The diagram shows the sequence for one such call.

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
        M-->>P: Return three probabilities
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

| Handler         | When it runs                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------- |
| `prePrompt`     | Before the harness sends a generation request to the provider.                                      |
| `preCompletion` | For each partial snapshot and again for the final message, before tool dispatch and persistence.    |
| `preTool`       | Before the permission check. If the handler replaces arguments, Durandal evaluates the replacement. |
| `postTool`      | After execution, with the tool call and its result.                                                 |

The [stream wrapper](../src/hooks/completion-stream.ts) clones partial events so handlers can edit snapshots without modifying the provider's buffer. The final message is separate. To apply a transformation to both displayed and stored text, handle both phases. The event argument is available only during the partial phase.

For handler signatures, see [ChatHooks](../src/hooks/handlers.ts). The [permission hook](../src/hooks/permissions.ts) remains active without custom handlers. If a call requires approval and no prompt is available, Durandal blocks the call.
