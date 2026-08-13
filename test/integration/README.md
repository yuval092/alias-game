# Integration tests (RTDB emulator)

This directory is reserved for **integration** tests: RTDB round-trip
serialization, multi-client convergence, presence (`onDisconnect`), and
timer/transaction behavior — i.e. the networking layer (`src/net`) talking to a
real Realtime Database *emulator*, not the pure `core` reducers (those live in
`test/unit`).

None are implemented yet (the directory contains only this note).

## Security rules

The security-rules suite lives in `test/rules/database.rules.test.ts`. It uses
`@firebase/rules-unit-testing` + the RTDB emulator and asserts every allow/deny
path. Run it with:

```sh
npm run test:rules
# expands to:
#   firebase emulators:exec --project demo-alias -c firebase/firebase.json \
#       --only database "vitest run test/rules"
```

`-c firebase/firebase.json` points the emulator at the config file (which lives
in the `firebase/` directory and references `database.rules.json`), and
`-P demo-alias` matches the `projectId` used by
`initializeTestEnvironment({ projectId: 'demo-alias' })` in the test.

The rules tests are self-gated: they skip automatically when
`FIREBASE_DATABASE_EMULATOR_HOST` is not set, so a plain `npm test` does not
require (or hang on) the emulator. The emulator injects that env var when run
via `emulators:exec`.

## Emulator requirement

`firebase emulators:exec` downloads and launches the Database emulator, which
requires a JDK (Java) on the system. Ensure Java is installed before running
`test:rules` in CI (the workflow should include `actions/setup-java`).
