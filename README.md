# JARVIS OMEGA ∞ V2

Private operating workspace for BarbersRewards SaaS. The Worker serves an owner-only command centre, durable internal workflows, authenticated source intelligence and a governed AI adviser.

```sh
npm ci
npm run build
npm test
npm run test:worker
npm run test:browser
npm run bench
npm run dev
```

Use Node.js 24 or later. The local server starts on `127.0.0.1:3000` with a synthetic owner and SQLite ledger. It cannot contact providers. `test:worker` uses local workerd and D1. `test:browser` uses Chromium and supports WebKit with `JARVIS_TEST_BROWSERS=chromium,webkit` when the corresponding browsers and system libraries are installed.

- [Architecture and defensive assessment](docs/ARCHITECTURE.md)
- [Integration and authority inventory](docs/INTEGRATIONS.md)
- [Migration, deployment and rollback](docs/OPERATIONS.md)
- [Consolidated evidence and remaining qualification](docs/QUALIFICATION.md)

`npm run build` produces the Cloudflare module Worker in `dist/`. It has no third-party runtime dependencies. The staging configuration is a disabled example with placeholder bindings and no route or cron enabled.
