# Development and releases

Use Node.js 24+ and npm. Run commands from the repository root after `npm ci`.

## Verify a change

```sh
npm run check
npm test
npm run build
```

Pull requests run the first two commands. Formatting differences fail the check. Run `npm run format` to fix them locally. Tests use local providers and temporary projects, so you do not need an API key.

## Verify the Nix package

Pull requests and tag builds also run `nix flake check --no-update-lock-file -L` on x64 Linux and Apple silicon macOS. Each runner builds the native package with the Bun version in `package-lock.json`, runs the tests, and checks the installed CLI. CI then builds the default flake output and checks its help text.

After changing `package-lock.json`, compute the dependency hash with the tool from the locked nixpkgs revision.

```sh
nix shell --inputs-from . --no-update-lock-file nixpkgs#prefetch-npm-deps -c prefetch-npm-deps package-lock.json
```

Update `npmDepsHash` in [nix/package.nix](../nix/package.nix) with the result and rerun the flake check. Commit the hash and npm lockfile together.

## Build release artifacts

Run `npm run build:release` to build and smoke-test the native executable and write its archive to `dist/assets/`. Add `-- --npm` to include `durandal-npm.tgz`. The [release scripts](../release/) do not publish these files.

## Publish a release

Push an annotated tag such as `v1.2.3` to publish version `1.2.3`. The tag message becomes the [release notes](https://github.com/abstract-base-method/durandal/releases). GitHub generates notes for lightweight tags.

The workflow reruns CI, builds for x64 and ARM64, and publishes the image and npm package with the repository's `GITHUB_TOKEN`. Check the visibility of both GitHub packages after the first release.

The release includes download links and SHA-256 checksums. If a release already exists for the tag, the workflow preserves its notes, adds install links, and uploads missing downloads. It stops if an existing file's checksum differs from the build.

Stable versions update `latest`. Prereleases such as `v1.2.3-rc.1` use npm's `next` tag and a versioned image. Other tags get a prerelease version of `0.0.0-tag.<run-id>`.
