# Install and configure Durandal

Run `durandal` from your project directory. Durandal uses this directory as the base for relative paths and [tool permissions](hooks.md), and automatically reads its `AGENTS.md`. Review project-level `durandal.toml` before enabling `--trust-project`.

## Install Durandal

Choose one of the following methods.

### Standalone executable

Download the Linux or macOS archive for your architecture from the [latest release](https://github.com/abstract-base-method/durandal/releases/latest). Extract `durandal` to a directory on your `PATH` and run `durandal --help`.

### npm

With Node.js 24+ and npm, install the release tarball:

```sh
npm install -g https://github.com/abstract-base-method/durandal/releases/latest/download/durandal-npm.tgz
```

If you configured [GitHub Packages](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry) for the `@abstract-base-method` scope, you can instead run `npm install -g @abstract-base-method/durandal`.

### Source

With Node.js 24+ and npm, clone the repository and start a chat:

```sh
git clone https://github.com/abstract-base-method/durandal.git
cd durandal
npm ci
npm run chat
```

To use the executable in another project, run `npm run build` and copy `dist/durandal` to a directory on your `PATH`.

### Docker

Mount your project at `/work`. The container runs as UID 1000. Use a named volume to retain provider credentials across runs.

```sh
docker run --rm -it -v "$PWD:/work" -v durandal-home:/home/durandal ghcr.io/abstract-base-method/durandal:latest
```

### Nix

With flakes enabled, run `nix run github:abstract-base-method/durandal` on x64 or ARM64 Linux or macOS. From a local clone, run `nix run .`.

For a declarative installation, add Durandal to your flake inputs and include `durandal` in your `outputs` arguments.

```nix
inputs.durandal.url = "github:abstract-base-method/durandal";
```

For Home Manager, add this module to your user's `modules` list. In a NixOS configuration with Home Manager, use it in `home-manager.users.<name>`.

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

Home Manager writes `$XDG_CONFIG_HOME/durandal/durandal.toml` only when `settings` is nonempty. Existing configurations can keep using `durandal.homeManagerModules.default`.

For NixOS, add the package to `environment.systemPackages` in a module where `durandal` is in scope. Each user keeps their own configuration.

```nix
{ pkgs, ... }:
{
  environment.systemPackages = [
    durandal.packages.${pkgs.stdenv.hostPlatform.system}.default
  ];
}
```

To build against your own package set, add `durandal.overlays.default` to `nixpkgs.overlays`. You can then use `pkgs.durandal` in `environment.systemPackages` or set `programs.durandal.package = pkgs.durandal;` in Home Manager.

## Start a session

1. Run `durandal`. Use `/login` to connect a provider unless you already have Pi credentials.
2. Enter `/model`, select a model with the arrow keys, and press **Enter**.
3. Type a prompt and press **Enter**. Review each tool request before you approve it. Press **Esc** to interrupt a reply.
4. Use `/help` to view shortcuts or `/quit` to exit and print the command to resume the chat. See [Commands](commands.md) for all slash commands, shortcuts, and command-line options.

The header shows a short title alongside the session name. Durandal asks the selected model for a title when you start or resume a session, after each completed turn, and after `/clear`. These background requests can incur provider charges. The title is temporary and leaves the session name unchanged.

Durandal also sends the title to the terminal using OSC 0. Terminals such as Rex, Ghostty, and iTerm2 can show it in a tab, pane, or window. A manually assigned title or terminal profile can override it. On exit, Durandal clears the session title and restores the previous title where the terminal supports it.

Use `/new` to start a session with a generated name. It keeps your model and reasoning effort, restores the launch permission settings, and drops session grants. The previous chat stays available with `durandal --session <name>`. Durandal saves a session when you send its first prompt.

Use `/clear` to reset the active context while keeping the session name and permissions.

Run `durandal --list` to list available models or `durandal --session <name>` to open a named session. Keep `.durandal/` out of version control. It contains conversations and tool results in plain text.

Session storage requires an owned directory with mode `0700` and owned, singly linked regular database and sidecar files with mode `0600`. Durandal migrates legacy `0644` database files inside a private directory. It rejects symbolic links and other unsafe storage locations.

## Configure Durandal

Durandal reads settings in the following order. Later settings override earlier ones.

1. `$XDG_CONFIG_HOME/durandal/durandal.toml` (default: `~/.config/durandal/durandal.toml`)
2. `./durandal.toml` (only with `--trust-project`)
3. `DURANDAL_CONFIG`, a file path or an inline JSON object
4. `DURANDAL_THEME`
5. Command-line flags

See [durandal.example.toml](../durandal.example.toml) for model defaults, custom themes, and per-tool rules. To change the permission mode for a single launch, run `durandal --permissions ask`.

The user configuration, explicit `DURANDAL_CONFIG` and command-line options can set permission rules, models, session choices and web access settings. Enable `--trust-project` only for a checkout whose configuration you have reviewed. It reads the project's configuration, including custom palettes.

Durandal automatically loads the launch directory's [AGENTS.md](https://agents.md/) as developer guidance. Each successful `read_file` or `read_content` call inside the project discovers applicable `AGENTS.md` files along the path from the project root to the file's directory. Durandal adds the guidance to the chat progressively, with closer applicable files taking precedence. User requests take precedence over project guidance. Each newly applied or revised file appears in the timeline as `durandal informed by <file path>`. Historical instruction paths are revalidated on launch before their guidance is used. Discovery also runs when file tools are disabled. Current project guidance is bounded to 128 instruction files and 1 MiB of text.

### Turn limits

Every turn shares one work budget across the root and child agents. To adjust the defaults, set any of the following positive integer values in trusted configuration.

```toml
[turnBudget]
modelAttempts = 128
toolAttempts = 256
agentLaunches = 16
agentDepth = 4
goalReviews = 8
durationMs = 1800000
```

When a limit is reached, Durandal stops the turn. You can continue in a new turn with fresh limits.

### Web access

With a working Docker or Podman runtime, an authorized `web_search` call can start a shared SearXNG container from a pinned image and records the launch in the timeline. Run `durandal clean` to stop the verified service. To use an existing server, set `searxngUrl` to its base URL and enable `json` in the server's [search formats](https://docs.searxng.org/dev/search_api.html). This also enables search on machines without a container runtime. `web_get` works independently of SearXNG.

If a container from an older Durandal release occupies the managed service name, inspect and stop it using your container runtime before starting a new managed search.

Each setting below is optional. For example, this configuration limits results and GET requests to `example.org` and its subdomains, excluding the `private.example.org` subtree.

```toml
[web]
searxngUrl = "https://search.example.net"
allowedDomains = ["example.org"]
deniedDomains = ["private.example.org"]
```

Use bare domain names. Omit `allowedDomains` to allow all domains that pass the blocklists. An empty allowlist allows none. Later configuration layers replace individual settings, including entire domain arrays. The [StevenBlack unified hosts list with gambling, porn and social extensions](https://github.com/StevenBlack/hosts/blob/master/alternates/gambling-porn-social/readme.md) and `deniedDomains` always take precedence.

Durandal downloads the hosts file from `raw.githubusercontent.com` on first approved use and caches it in memory for one hour. If the download fails or the entry count does not match, both tools fail closed. Domain rules apply to search results, GET destinations, redirects and extracted links. Search approval identifies the destination and any managed infrastructure effects. SearXNG receives the query and can pass it to its search engines. See [Web tools](tools.md#web) for examples.

### Appearance

Use `/theme` to preview built-in and custom themes. Move with **↑** and **↓** or type to filter. The UI previews the highlighted theme. Press **Enter** to save it or **Esc** to restore the previous theme. You can also apply a theme directly with `/theme eldritch` or `/theme system` for terminal colors. Durandal saves the name in `.durandal/sessions.db` for all sessions in this project, without editing your config files.

At startup, `--theme`, `DURANDAL_THEME`, and the `theme` setting in your config take precedence over the saved choice, in that order. If you use Home Manager, omit `settings.theme` to keep your `/theme` choice across restarts. You can still define custom palettes under `settings.themes`. If no saved theme is available, Durandal uses `marathon`.

To customize the default palette, set `base = "marathon"` in your custom theme. Themes that omit `base` still inherit Eldritch.

Press **Esc** or **Enter** to skip the two-second boot animation, or set `launchLogo = false` to disable it. The line tracks the animation. If tool initialization takes longer, Durandal waits for it to finish before opening the chat.
