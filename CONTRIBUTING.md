# Contributing to Cognelle

Report bugs and discuss feature ideas in [GitHub Issues](https://github.com/tedy69/cognelle/issues). Include the version or commit, steps to reproduce, and what you expected to happen. Keep API keys, private documents, and conversation data out of reports. See [SECURITY.md](SECURITY.md) for private vulnerability reports.

Fork the repository, branch from `main`, and open a pull request against `tedy69/cognelle:main`. Describe the change and how you verified it. For UI changes, include screenshots of the affected states.

Use Node.js 22.12 or newer and the pnpm version declared in [package.json](package.json).

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Follow the [local setup](README.md#run-with-docker-compose) to run the app and the [test guide](docs/testing.md) for database integration and browser tests. The deterministic test provider lets you exercise chat and retrieval without paying for an AI provider.
