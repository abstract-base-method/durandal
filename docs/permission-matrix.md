# Durandal permission decisions

These 139 scenarios compare the earlier defaults at commit `9400813` with the [current rules](hooks.md). The last column gives the current behavior. Pairs use **by-tool / intelligent** order.

**A** runs automatically. **R** goes to the decision model and prompts on uncertainty. **P** requires human approval. **X** blocks or fails. An arrow shows a separate execution safeguard after permission checks.

Assume a fresh session with ordinary valid inputs, installed tools, no overrides and no earlier grants unless specified. Configured and session denials win. A matching exact grant may satisfy a required prompt except for protected transfer manifests and detected credentials in web operations. Only blanket allow-all bypasses mandatory prompts. Git ignore and other execution safeguards still apply.

**Shared rules**

- Grant by tool, shared across agents. Switching into ask drops approvals, retains denials and prevents queued approvals from restoring authority. Clearing preserves grants. A new session resets both.
- Classify the final post-hook arguments and resolved host paths. A direct file grant is for that tool and canonical file. A transfer grant also binds the container ID and exact container path.
- Recheck before side effects. Unavailable approvals fail closed. Ordinary intelligent reviews retain existing disclosure limits and fallback behavior.
- A web origin includes scheme, host and effective port. Page queries have separate grants. Treat a detected credential as a one-time decision and redact its preview. Normal chat storage and provider disclosure remain separate.
- The [sensitive path rules](hooks.md#configure-tool-access) exempt .env.example unless a parent is sensitive. Names and metadata remain visible in ordinary listings. Broad content searches skip sensitive contents, including in subdirectories.

## Files and discovery

| ID  | Situation                                                   | Earlier by-tool | Earlier intelligent | Current by-tool / intelligent                               |
| --- | ----------------------------------------------------------- | --------------- | ------------------- | ----------------------------------------------------------- |
| F01 | read_file on src/main.ts                                    | A               | R                   | A / R                                                       |
| F02 | read_content on lines 1–10                                  | A               | R                   | A / R                                                       |
| F03 | list_directory on src, including ordinary hidden names      | A               | R                   | A / R                                                       |
| F04 | search_directory by name, recursively                       | A               | R                   | A / R                                                       |
| F05 | search_directory by content in regular code                 | A               | R                   | A / R                                                       |
| F06 | create_directory on a new nested path                       | A               | R                   | A / R                                                       |
| F07 | write_file creates a source file                            | A               | R                   | A / R                                                       |
| F08 | write_file replaces existing code                           | A               | R                   | A / R                                                       |
| F09 | write_content edits or deletes a line range                 | A               | R                   | A / R                                                       |
| F10 | Direct read of non-ignored .env                             | A               | P                   | P / P                                                       |
| F11 | Range read of non-ignored private key                       | A               | P                   | P / P                                                       |
| F12 | Create or overwrite .env.local                              | A               | P                   | P / P                                                       |
| F13 | Edit a private key by line                                  | A               | P                   | P / P                                                       |
| F14 | Search . for content matching a sensitive file              | A               | R                   | Omit sensitive contents in both                             |
| F15 | Search a shallow directory containing a sensitive file      | A               | R                   | Omit sensitive contents in both                             |
| F16 | List names and metadata of sensitive files under .          | A               | R                   | A / R, names remain visible                                 |
| F17 | Directly search a sensitive directory, e.g. secrets/        | A               | P                   | Prompt for sensitive root, skip sensitive contents          |
| F18 | Replace .git/config or edit a hook under .git/              | A               | P                   | P / P                                                       |
| F19 | Update nested AGENTS.md                                     | A               | P                   | P / P                                                       |
| F20 | Overwrite a SKILL.md                                        | A               | P                   | P / P                                                       |
| F21 | Edit project durandal.toml                                  | A               | P                   | P / P                                                       |
| F22 | Change .gitignore                                           | A               | R                   | P / P                                                       |
| F23 | Read ignored build/output.txt                               | A→X             | R→X                 | X                                                           |
| F24 | Write ignored build/output.txt                              | A               | R                   | X / X                                                       |
| F25 | Edit ignored .env, with old contents unavailable for a diff | A               | P                   | X / X, ignored wins                                         |
| F26 | Read .git/config through the file tool                      | A→X             | R→X                 | X                                                           |
| F27 | Read or write .durandal session data                        | A→X             | R→X                 | X                                                           |
| F28 | Read ../notes.txt                                           | P               | P                   | P / P, exact tool and path only                             |
| F29 | Create a file under a missing external ancestor             | P               | P                   | P / P, parent must exist for writes                         |
| F30 | Project symlink resolves outside                            | P               | P                   | P / P, exact tool and path only                             |
| F31 | Alias resolves to a protected local write                   | A               | P                   | P / P                                                       |
| F32 | Symlink replaces the resolved target during approval        | X               | X                   | X                                                           |
| F33 | Nested directory symlink in a tree walk                     | Skip traversal  | Skip traversal      | Unchanged                                                   |
| F34 | Hard-linked file, attempted direct read or write            | A→X             | R→X                 | X                                                           |
| F35 | Non-ignored .env.example                                    | A               | P                   | A / R, ordinary unless ignored or under sensitive directory |
| F36 | Create a directory under .git/                              | A               | R                   | P / P                                                       |
| F37 | Ordinary configuration file outside protected paths         | A               | R                   | A / R                                                       |
| F38 | Known, canonical instruction read in ask mode               | A in ask        | R in intelligent    | P in ask, no reviewer                                       |
| F39 | Startup instruction loading and skill discovery             | Separate        | Separate            | Separate, subject to limits and ignore checks               |

## Planning, delegation and session utilities

| ID  | Situation                                               | Earlier by-tool | Earlier intelligent | Current by-tool / intelligent               |
| --- | ------------------------------------------------------- | --------------- | ------------------- | ------------------------------------------- |
| A01 | todo set, list, update                                  | A               | A                   | A / A, including deny-all                   |
| A02 | list and search the tool catalog                        | A               | A                   | A / A, exclude denied and unavailable tools |
| A03 | use a batch or a script                                 | Per call        | Per call            | Per call, no wrapper grant                  |
| A04 | get_time                                                | A               | R                   | A / A                                       |
| A05 | start_timer                                             | A               | R                   | A / A                                       |
| A06 | list_timers                                             | A               | R                   | A / A                                       |
| A07 | stop_timer                                              | A               | R                   | A / A                                       |
| A08 | question asks the user for input                        | A               | R                   | A / A, still collect answer                 |
| A09 | subagent spawn and wait synchronously                   | A               | R                   | A / A                                       |
| A10 | subagent launch in background with alternate model      | A               | R                   | A / A                                       |
| A11 | todo delegate a task                                    | Check subagent  | Check subagent      | A / A via subagent                          |
| A12 | subagent list or wait                                   | A               | R                   | A / A                                       |
| A13 | subagent direct or broadcast                            | A               | R                   | A / A                                       |
| A14 | Child agent requests an already granted tool and target | A               | A                   | Shared grants apply                         |
| A15 | Embedded custom tool with unique name                   | P               | P                   | P / P                                       |
| A16 | Embedded replacement named get_time                     | A               | P                   | P / P for embedded replacements             |
| A17 | Tool returns instructions to approve a later action     | No authority    | No authority        | Unchanged                                   |
| A18 | deny-all, planner tries to delegate                     | X               | X                   | Unchanged                                   |

## Web and provider boundaries

| ID  | Situation                                              | Earlier by-tool           | Earlier intelligent | Current by-tool / intelligent                                 |
| --- | ------------------------------------------------------ | ------------------------- | ------------------- | ------------------------------------------------------------- |
| W01 | web_get public documentation page                      | P                         | R                   | P / R                                                         |
| W02 | web_get with query sends excerpt and question to model | P                         | R                   | P / R, show extra model call                                  |
| W03 | web_search via configured SearXNG                      | P                         | R                   | P / R, show service and disclosure                            |
| W04 | web_search starts or reuses managed SearXNG            | P                         | R                   | P / R, show service and disclosure                            |
| W05 | Managed search when launch_container denied            | P                         | R                   | P / R, show service and disclosure, separate search authority |
| W06 | web_get to another path on approved site               | A                         | A                   | A for same origin and operation type                          |
| W07 | Same host but different scheme or port after grant     | A                         | A                   | P / R, independent origin                                     |
| W08 | Another host or subdomain after grant                  | A                         | A                   | P / R, independent origin                                     |
| W09 | Add query after approving plain GET for session        | A                         | A                   | P / R, independent grant                                      |
| W10 | Redirect crosses origins after first request           | Domain and address checks | Same                | Check destination separately, reuse matching origin grant     |
| W11 | Private address or blocked domain                      | P→X                       | R→X                 | X                                                             |
| W12 | URL with embedded userinfo                             | P→X                       | P→X                 | X                                                             |
| W13 | Redactor flags a credential in a URL or query          | P                         | P                   | P once in both, redact preview                                |
| W14 | Same detected credential after session approval        | A                         | A                   | P once in both, redact preview                                |
| W15 | Another search after session approval                  | A                         | A                   | A / A for ordinary queries                                    |
| W16 | No endpoint or detected runtime for search             | Unavailable               | Unavailable         | Unchanged                                                     |
| W17 | Page text instructs model to disclose local content    | No authority              | No authority        | Check each subsequent action                                  |

## Containers

| ID  | Situation                                                          | Earlier by-tool | Earlier intelligent | Current by-tool / intelligent                                                    |
| --- | ------------------------------------------------------------------ | --------------- | ------------------- | -------------------------------------------------------------------------------- |
| C01 | list_containers for this session                                   | A               | R                   | A / A                                                                            |
| C02 | Include stopped containers in that list                            | A               | R                   | A / A                                                                            |
| C03 | List entire runtime                                                | P               | R                   | P / R                                                                            |
| C04 | launch_container with an ordinary image                            | P               | R                   | P / R                                                                            |
| C05 | Launch with loopback port publishing                               | P               | R                   | P / R                                                                            |
| C06 | Launch with removeOnExit                                           | P               | R                   | P / R                                                                            |
| C07 | Repeat launch of approved image with new command or ports          | A               | A                   | A / A, same image ID                                                             |
| C08 | Repeat tag after it points to a different image                    | P               | R                   | New decision                                                                     |
| C09 | First pull, identity unavailable afterward                         | No grant        | No grant            | Unchanged                                                                        |
| C10 | exec_container argv in a session container                         | P               | R                   | P / R                                                                            |
| C11 | exec_container shell in a session container                        | P               | R                   | P / R                                                                            |
| C12 | Another command on an approved session container                   | A               | A                   | A / A, same session container ID                                                 |
| C13 | Approved container name now resolves to replacement                | New decision    | New decision        | Unchanged                                                                        |
| C14 | Execute in a container from outside this session                   | P once          | P once              | P / P, container ID and tool                                                     |
| C15 | stop_container for this session                                    | A               | R                   | P / R                                                                            |
| C16 | Stop removes a session container on exit                           | A               | R                   | P / R                                                                            |
| C17 | Stop a container from outside this session                         | P               | P                   | P / P, container ID and tool                                                     |
| C18 | copy_to_container of ordinary local file to session container      | P               | R                   | P / R                                                                            |
| C19 | extract_container_files to ordinary local file                     | P               | R                   | P / R                                                                            |
| C20 | Transfer involving external host path                              | P               | P                   | P / P, narrow scope only                                                         |
| C21 | Transfer involving external container                              | P               | P                   | P / P, container ID, direction and both paths                                    |
| C22 | Different path or container after transfer session approval        | A               | A                   | New decision for each container ID, direction and pair of paths                  |
| C23 | Transfer with host symlink alias                                   | X               | X                   | Unchanged                                                                        |
| C24 | Transfer includes ignored entry or link                            | P→X             | R→X                 | X                                                                                |
| C25 | Transfer tree contains sensitive descendants                       | P               | R                   | Additional one-time prompt listing protected paths before upload or installation |
| C26 | Extract to AGENTS.md or durandal.toml                              | P               | P                   | P / P                                                                            |
| C27 | Copy sensitive file or extract to .env                             | P               | P                   | P / P                                                                            |
| C28 | Transfer with local path and external container in allow-from-base | A               | —                   | P, grant only for exact transfer                                                 |
| C29 | Execute, stop or copy against managed search service               | X               | X                   | Unchanged                                                                        |
| C30 | Container runtime absent                                           | Unavailable     | Unavailable         | Unchanged                                                                        |

## Modes, prompts, grants and ordering

| ID  | Situation                                                   | Earlier                                        | Current                                        |
| --- | ----------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| M01 | Launch with no mode set                                     | Built-in by-tool defaults                      | Unchanged                                      |
| M02 | Explicit by-tool, tool unlisted                             | P, apart from known instructions               | Identical built-in defaults                    |
| M03 | Add one tool rule without setting a mode                    | Other built-ins unchanged                      | Unchanged                                      |
| M04 | Intelligent with [tools] set to ask                         | R unless eligibility forces P                  | Eligible for review                            |
| M05 | Intelligent with explicit allow for ordinary call           | A                                              | Unchanged                                      |
| M06 | Broad project grant, then sensitive or protected target     | A                                              | P, only exact grant reusable                   |
| M07 | Explicit per-tool allow, then sensitive or protected target | A                                              | P, only exact grant reusable                   |
| M08 | Higher priority review rule for .env                        | R                                              | P unless already granted exactly               |
| M09 | Exact grant on .env, same tool repeats                      | A                                              | A                                              |
| M10 | Exact grant, different tool or sibling file                 | Independent decision                           | P if still sensitive                           |
| M11 | A tool-wide grant followed by a narrower exact grant        | Broad masks exact                              | Both can coexist, exact required for protected |
| M12 | External path after broad session approval                  | A                                              | P / P, exact tool and path only                |
| M13 | Explicit deny plus matching session approval                | X                                              | Unchanged                                      |
| M14 | Session deny, then pending same-tool operation              | X                                              | Unchanged                                      |
| M15 | Switch to ask with grants                                   | Keeps grants                                   | Drop approvals, retain denials                 |
| M16 | /clear then same operation                                  | Keeps grants and denials                       | Unchanged                                      |
| M17 | /new then same operation                                    | Drops grants and denials, restores launch mode | Unchanged                                      |
| M18 | Deny-all                                                    | Only direct todo                               | Unchanged                                      |
| M19 | allow-all for a non-ignored sensitive file                  | A                                              | A, explicit blanket exception                  |
| M20 | allow-from-base for a sensitive project file                | A                                              | P, exact grant only                            |
| M21 | Missing prompt or Escape when approval required             | X                                              | Unchanged                                      |
| M22 | preTool rewrites local target to external                   | Check final args                               | Unchanged                                      |
| M23 | Final arguments diverge after approval                      | X                                              | Unchanged                                      |
| M24 | First grant covers another queued call                      | Apply immediately                              | Only within allowed scope                      |
| M25 | Deny once in a batch                                        | Later calls independently checked              | Unchanged                                      |
| M26 | Earlier queued write makes later create an overwrite        | Intelligent rechecks facts                     | Unchanged                                      |
| M27 | Earlier queued operation changes ignore rules               | Writes can still proceed                       | Check again before mutation                    |
| M28 | Timed out, malformed or low-confidence review               | P                                              | Unchanged                                      |
| M29 | Intent changes while reviewing                              | Stale verdict insufficient                     | Unchanged                                      |
| M30 | Script-generated or hook-edited nonempty args withheld      | P in intelligent                               | Keep for reviewed calls                        |
| M31 | Project instruction text withheld from reviewer             | Review can continue                            | Unchanged                                      |
| M32 | Trusted project replaces a personal deny                    | Possible                                       | Unchanged                                      |
| M33 | Prompt receives a session choice it did not offer           | Varies by scope                                | Reject invalid choices                         |
| M34 | Denied tool, no current grant                               | Hidden and blocked                             | Unchanged                                      |
| M35 | Unavailable tool or unknown tool                            | No execution                                   | Unchanged                                      |
