# Contributing

## Build and test

You need Node 24 or newer and pnpm 11 or newer.

```sh
pnpm install
pnpm build              # production bundle in dist/: main.js, manifest.json, styles.css
pnpm dev                # watch build
pnpm dev:examplesVault  # watch build straight into the example vault
pnpm test               # Vitest
pnpm typecheck          # tsc --noEmit
pnpm verify             # the standard checks and the build; a change is done when this passes
```

To try your build, run `pnpm dev:examplesVault` and open `examples/` as a vault. [examples/README.md](examples/README.md) says what each board shows.

Unit tests cover reading and writing card notes, which column each card lands in and which cards nest under which, lanes, unread comments, drag handling and the UI. A round-trip test over the cards in `test/fixtures/` checks that adding a comment, a history line and a subtask keeps the properties, the description and every existing entry. The `dist/` output, `node_modules` and the pnpm store are git-ignored.

## Commit messages

Write commit messages as [Conventional Commits](https://www.conventionalcommits.org/), starting with a type such as `feat:`, `fix:` or `docs:`. The release tooling builds `CHANGELOG.md` from them, grouped by type.

## Releasing

[docs/releasing.md](docs/releasing.md) covers cutting a release and what the community directory's scanner checks.
