# Hooks and permissions

Use permissions to control which tools can run. Use hooks to inspect or change model requests, responses, and tool calls when you embed Durandal. You can configure permissions in `durandal.toml`. Hook handlers run in application code.

## Configure tool access

By default, Durandal allows `read_file`, `read_content`, `list_directory` and `search_directory` when the resolved path is inside the launch directory. It allows `question` without a separate approval. External reads, writes, directory creation, subagent calls and all container tools require approval.

To override individual defaults, add a `[tools]` table to your [configuration](setup.md#configure-durandal) or use `--tool`. For example, to block container launches while keeping the other defaults, use the following setting.

```toml
[tools]
launch_container = "deny"
```

Only `by-tool` reads the `[tools]` table. Use the exact [tool names](tools.md) and one of `ask`, `allow`, `allow-from-base`, or `deny`. Setting `permissions = "by-tool"` or `--permissions by-tool` explicitly makes unlisted tools default to `ask`. Blocking `launch_container` does not prevent `exec_container` from running commands in existing containers.

| Mode                | Behavior                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `ask`               | Request approval unless a session grant covers the call.                                                           |
| `allow-from-base`   | Allow calls with a resolved `path` inside the launch directory. Ask for external paths and calls without a `path`. |
| `allow-all`         | Allow all available tools unless you denied them for the session.                                                  |
| `deny-all`          | Disable all tools.                                                                                                 |
| `by-tool` (default) | Apply the rule for each tool independently.                                                                        |

Use `/permissions` to change the current mode. You can switch back to `by-tool` only if the session started in that mode. Durandal refreshes the list of available tools when the mode changes.

## Session grants

The approval dialog shows the requesting agent and the arguments the tool would receive. Choose **allow this time** for a single call or **allow for this session** to reuse the decision. For calls with a `path`, press **Tab** to select the exact path, the launch directory and its contents, or all paths. The launch directory option appears only for local targets.

Grants apply to one tool and all agents in the active session. A grant for `read_file` does not authorize `write_file`. A policy denial or session denial overrides an allowance. Switching to `ask` does not clear existing grants. Press **Esc** to deny one call, or select **deny tool for this session** to disable the tool.

`/clear` keeps the current mode, grants, and denials. `/new` restores the permission mode from launch and discards session grants and denials.

Durandal resolves the top-level `path` and host mount sources before it displays a prompt. It blocks an approval if a resolved path changes while the prompt is open. A container launch requires a tool-level decision even when every mount is local. Review writable mounts separately from file tool permissions.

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
    opt Approval required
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
