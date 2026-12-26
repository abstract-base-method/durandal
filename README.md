<p align="center">
  <img src="durandal.png" width="160" height="160" alt="Durandal logo">
</p>

<h1 align="center">Durandal</h1>

<p align="center">
  <strong>A full-screen AI coding assistant for your terminal.</strong><br>
  Explore code, edit files, and delegate tasks to agents.
</p>

## Quick start

With **Node.js 24+** and **npm**, run these commands in your terminal.

```sh
git clone https://github.com/abstract-base-method/durandal.git
cd durandal
npm ci
npm run chat
```

**Using Nix?** Run `nix run .` from the cloned repository with flakes enabled, or
[install with Home Manager or NixOS](#nix).

## Your first chat

1. **Connect a provider** with `/login`. Skip this if you already use Pi credentials.
2. **Choose a model** with `/model`. Use the arrow keys and press <kbd>Enter</kbd>.
3. **Send your first prompt** with <kbd>Enter</kbd>.

   > Trace a prompt from the moment I press Enter to the first streamed reply. Which files should I read first?

Durandal asks before each tool call by default. Review the request, then approve or deny it.

| In chat                        | Action                                                                 |
| ------------------------------ | ---------------------------------------------------------------------- |
| `$filename`                    | Find a file and insert its path with <kbd>Tab</kbd>                    |
| <kbd>Ctrl</kbd> + <kbd>O</kbd> | Inspect tool calls and results                                         |
| <kbd>Esc</kbd>                 | Interrupt a reply                                                      |
| `/goal <request>`              | Keep working until a reviewer confirms completion or reports a blocker |
| `/agents`                      | Browse the agent tree and read individual chats                        |
| `/permissions`                 | Change tool permissions for this session                               |
| `/help`                        | Show commands and shortcuts                                            |
| `/quit`                        | Exit and print the command to resume your chat                         |

## Use Durandal in your own project

Download a standalone archive from the [latest release](https://github.com/abstract-base-method/durandal/releases/latest)
for Linux or macOS. Extract `durandal` into a directory on your `PATH`. To build it
from source, run `npm run build` and copy `dist/durandal` there.

With Node.js 24+, you can install the release tarball directly.

```sh
npm install -g https://github.com/abstract-base-method/durandal/releases/latest/download/durandal-npm.tgz
durandal --help
```

If your package manager already uses [GitHub Packages](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry)
for the `@abstract-base-method` scope, use `npm install -g @abstract-base-method/durandal`.

Run `durandal` from your project directory, or mount the project at `/work` in Docker.
The container runs as UID 1000. Mount a named volume to keep provider credentials across runs.

```sh
docker run --rm -it -v "$PWD:/work" -v durandal-home:/home/durandal ghcr.io/abstract-base-method/durandal:latest
```

See [durandal.example.toml](durandal.example.toml) for themes, model defaults,
and tool permissions.

> [!IMPORTANT]
> Keep `.durandal/` out of version control. It stores conversations and tool results in plain text.

## Nix

Run `nix run github:abstract-base-method/durandal` on x64 or ARM64 Linux and macOS.
For a declarative install, add Durandal to your flake inputs and include `durandal`
in your `outputs` arguments.

```nix
inputs.durandal.url = "github:abstract-base-method/durandal";
```

For **Home Manager**, add this module to your user's `modules` list. Inside a NixOS
configuration with Home Manager, use it in `home-manager.users.<name>`.

```nix
{
  imports = [ durandal.homeModules.default ];
  programs.durandal = {
    enable = true;
    settings = {
      theme = "eldritch";
      launchLogo = false;
    };
  };
}
```

Home Manager writes `$XDG_CONFIG_HOME/durandal/durandal.toml` only when `settings`
is nonempty. Existing configurations can keep using `durandal.homeManagerModules.default`.

For **NixOS**, add the package to `environment.systemPackages` in a module where
`durandal` is in scope. Each user keeps their own configuration.

```nix
{ pkgs, ... }:
{
  environment.systemPackages = [
    durandal.packages.${pkgs.stdenv.hostPlatform.system}.default
  ];
}
```

To build against your own package set, add `durandal.overlays.default` to
`nixpkgs.overlays`. You can then use `pkgs.durandal` in `environment.systemPackages`
or set `programs.durandal.package = pkgs.durandal;` in Home Manager.

## Follow a prompt through the code

1. [Keyboard input](src/ui/bind-input.ts) passes the editor contents to
   [submit](src/ui/submit.ts), which handles slash commands and sends prompts to the
   [turn queue](src/ui/turn-queue.ts).
2. The queue calls [Chat](src/chat/session.ts). The [turn runner](src/chat/turn.ts)
   submits each prompt and handles cancellation and goal reviews.
3. The [conversation](src/chat/conversation.ts) streams the reply to the
   [transcript](src/ui/transcript.ts). The [harness](src/chat/harness.ts) connects
   tools and hooks. Permissions apply after `preTool` edits the arguments.

Each built-in tool has its own directory under [src/tools](src/tools). Its entry point
implements [`ToolModule`](src/tools/core/tool.ts) and declares the service it needs.
The [registry](src/tools/index.ts) supplies that service when it creates the session's tools.
The terminal enables `discoverTools` when opening a chat. Embedded callers can omit
it to avoid probing external programs. Changes to `/permissions` refresh which
available tools the model can call.

Each conversation runs tool calls in order. The `subagent` tool's `spawn` action waits
for one child to finish. To run children concurrently, use `launch` for each task,
then `wait` for each returned ID. The agents in a session share a [file writer](src/tools/core/file-writer.ts)
that keeps each read and edit together.

Run `npm run check`, `npm test`, and `npm run build` from the repository root.
The tests use local providers and temporary projects, so you can run them without an API key.

## Pull request CI

Pull requests run `npm run check` and `npm test`. Formatting differences fail the check.
Run `npm run format` to fix them locally.

## Releases

Run `npm run build:release` to build and smoke-test the native executable and write
its archive to `dist/assets/`. Add `-- --npm` to include `durandal-npm.tgz`.
These commands use the [release scripts](release/) and publish nothing.
Run `nix flake check` to build and test the [Nix package](nix/package.nix).

Push an annotated tag such as `v1.2.3` to publish version `1.2.3`. The tag message
becomes the [release notes](https://github.com/abstract-base-method/durandal/releases).
GitHub generates notes for lightweight tags. If the tag already has a GitHub release,
the workflow keeps its notes, adds install links, and uploads missing downloads.
It stops if an existing file's checksum differs from the build.

The workflow reruns CI, builds for x64 and ARM64, and publishes the image and npm
package with the repository's `GITHUB_TOKEN`.
The release includes download links and SHA-256 checksums. Check the visibility of
both GitHub packages after the first release.

Stable versions update `latest`. Prereleases such as `v1.2.3-rc.1` use npm's `next` tag
and a versioned image. Other tag names get a prerelease version of `0.0.0-tag.<run-id>`.
