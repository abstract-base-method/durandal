# Durandal

Node.js 24+, npm workspaces, strict TypeScript. Run commands from the repository root.

## Type safety

- Explicitly type every parameter and return value in new or changed functions, methods,
  arrows, and callbacks, including tests. Type destructured inputs as a whole. Use `void`
  for no result and `Promise<T>` for async returns. A declared function type may supply both.
- Accept untrusted data as `unknown`. Validate at the boundary. Derive types from Pi schemas
  with `Static<typeof schema>` instead of duplicating shapes.
- Model alternatives with discriminated unions. Handle every case, missing index, and
  optional value explicitly. Distinguish omitted properties from explicit `undefined`.
- No `any`, unsafe casts, non-null assertions, or suppressed diagnostics. Narrow with guards.
- Use erasable ESM syntax, relative `.ts` imports, `import type`, and `node:` built-ins.

## File boundaries

- Give each file one responsibility. Name it in kebab-case. Keep private helpers and types
  beside their owner. Split independently changing behavior into focused modules.
- Keep option parsing in `src/cli/`, session logic in `src/chat/`, and rendering and input
  in `src/ui/`. Access the session through `Chat` in `src/chat/session.ts`.
- Compose `@durandal/tools` and `@durandal/hooks` in `src/chat/harness.ts`. Neither workspace
  may import the other. Use package exports across workspace boundaries.
- Define one tool per file. Register tools in `src/tools/index.ts` and hooks in
  `src/hooks/defaults.ts`. Check permissions after `preTool` edits. Default to asking.
  Keep grants session-local and tool execution sequential.

## Verification

- Cover behavior changes and failure paths in `test/*.test.ts` with `node:test`. Keep tests
  offline with faux providers, `MemoryStorage`, and temporary directories.
- For code changes, run `npm run check`, `npm test`, and `npm run build`.
- After lockfile changes, refresh `npmDepsHash` in `nix/package.nix` with
  `prefetch-npm-deps package-lock.json`. Run `nix flake check` for packaging changes.
