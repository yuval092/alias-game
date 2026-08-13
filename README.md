# Alias — web party game

Mobile-first, multiplayer party game faithful to the classic Alias (Israeli "red"
classic). One phone per team, played in person around a table. Static React SPA
on GitHub Pages with hash routing, backed by Firebase Realtime Database (free tier).

See [docs/PLAN.md](docs/PLAN.md) for the full architecture and implementation plan.

## Stack

- Vite + React 19 + TypeScript (strict)
- Framer Motion for animation
- Design tokens as CSS custom properties (`src/ui/styles/tokens.css`)
- Vitest (unit), Playwright (E2E), Firebase emulator + rules-unit-testing
- Zero external runtime dependencies in the shell (system font stack)

## Setup

```bash
npm install
```

## Scripts

| Script              | Action                                   |
| ------------------- | ---------------------------------------- |
| `npm run dev`       | Start Vite dev server (port 5173)        |
| `npm run build`     | Type-check then production build (dist/) |
| `npm run preview`   | Preview the production build             |
| `npm test`          | Run unit tests (Vitest, run once)        |
| `npm run test:watch`| Run unit tests in watch mode             |
| `npm run lint`      | Lint (ESLint flat config)                |
| `npm run typecheck` | Type-check without emitting              |
| `npm run test:e2e`  | Run Playwright E2E tests                 |

## Layout

```
src/core/    pure game logic   (placeholder)
src/net/     Firebase adapter  (placeholder)
src/i18n/    en/he dictionaries(placeholder)
src/store/   state store       (placeholder)
src/ui/      components + styles
test/        unit / integration / rules / e2e
firebase/    RTDB rules + firebase config
```
