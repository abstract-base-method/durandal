# Security review guide

Durandal runs with the privileges of the user who starts it. **Tool permissions are not a sandbox.** Assume a model can request any available tool with arguments chosen by an attacker. Review whether Durandal would enforce the user's policy even if the model ignored every instruction.

## Threat model

Protect the user's files, credentials, private conversations, container workloads, and ability to make an informed approval decision.

| Boundary                    | What can go wrong                                                                                                                                                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project → startup           | Durandal automatically reads applicable `AGENTS.md` guidance and discovers skills. `--trust-project` additionally loads project configuration, including permission rules. See [configuration precedence](docs/setup.md#configure-durandal). |
| Project or provider → agent | `AGENTS.md`, skill metadata and instructions, file contents, tool output, model replies, and agent messages can steer calls. None constitutes user approval. A goal review is feedback, not a grant.                                         |
| Agent → host                | An apparently local path can resolve outside the project. A container command can access mounted data or affect an existing workload. The launch directory is a policy reference point, not a filesystem jail.                               |
| Session → provider or disk  | Prompts and tool results can reach the selected provider. `.durandal/` stores conversations and results in plain text. Keep it out of version control. Git ignore rules are not a confidentiality boundary.                                  |

The local application, its dependencies, and in-process hooks and custom tools are trusted code. A hook can perform I/O independently of tool dispatch. Tool policy does not constrain that code, protect against a compromised host, or undo data disclosure after a call runs.

## Review a change

Trace one concrete request from input to side effect and back through the [session harness](src/chat/harness.ts). In the pull request, identify who controls the input, what authority the change uses, where the result goes, and which test demonstrates that a denied request has no side effect.

### Authorization and concurrency

- Validate untrusted input at the boundary. Check the **final** arguments after `preTool` edits in the [permission hook](src/hooks/permissions.ts). The approval dialog must identify the requesting agent and show the arguments that will execute. Hiding a tool from the model is not enforcement.
- Default to `ask` for tools without a [built-in rule](docs/hooks.md#configure-tool-access). If approval is required but the prompt is unavailable, cancelled, or denied, do not execute. Policy and session denials override allowances. Derive user intent from actual user input and steering. Require explicit approval for sensitive operations under intelligent permissions.
- Preserve [grant scope](docs/hooks.md#session-grants) for each tool, target and session. Agents share grants. `/clear` retains them and `/new` drops them and restores launch policy. Entering `ask` clears positive grants while retaining denials. Test revoked approvals before dispatch and one-time checks on new web destinations and staged transfer contents.
- Keep tool execution sequential within each conversation, including cancellation and nested-task cleanup. Children can overlap. Recheck automatic decisions immediately before dispatch, including the policy and user intent that authorized them. Test cancellation and policy changes while a prompt is open.

### Files and containers

- Resolve host paths against the launch directory before checking scope. Review absolute paths, `..`, symlinked parents, and destinations that do not exist yet. Block approval if a resolved target changes while waiting. Rechecking is not an atomic guarantee against concurrent filesystem changes.
- Container launches must not accept host mounts. Keep the host side of each copy in the top-level `path`. Apply the same approval policy as other tools and enforce Git ignore rules in both directions even when a copy is automatically approved. Never pass a host directory to `cp` or let an extraction write unchecked paths into the project.
- Review [container tools](docs/tools.md#containers) independently. Existing containers may already have access to host data. Preserve loopback port binding. Managed web search also requires permission to launch its pinned service image. Verify the service identity and search destination, and account for cancellation of runtime clients while container commands may continue.

### Disclosure and presentation

- Trace sensitive data through provider requests, partial and final replies, child timelines, diagnostics, and session storage. Redacting the terminal alone does not redact stored or transmitted data. Keep credentials out of prompts, errors, logs, and test fixtures.
- Check that untrusted text, including filenames and command output, cannot use terminal control characters or misleading formatting to disguise the target or imitate an approval prompt.
- Bound model requests, tool activity, delegation, filesystem input, search results, and persisted output. Verify denial and cancellation paths, including background provider requests and nested tools.

## Verify the boundary

Use offline `node:test` cases in `test/*.test.ts` with faux providers, `MemoryStorage`, temporary directories, and the [container fixture](test/container-fixture.ts) as appropriate. Test an allowed call and its denied counterpart. Assert the executed arguments and actual side effects, not just the dialog text.

For example, have a `preTool` hook replace a local write target with an external path under `allow-from-base`. Verify that the prompt shows the external path and that denying it leaves both files untouched. See [hook tests](test/hooks.test.ts) and [permission tests](test/permissions.test.ts).

For code changes, run `npm run check`, `npm test`, and `npm run build` from the repository root. See [development](docs/development.md) for packaging checks.
