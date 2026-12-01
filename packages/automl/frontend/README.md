# AutoML UI

A modern web interface for generating and visualizing AutoML models. Built with React 18, TypeScript, and PatternFly components.

---

## Overview

The AutoML UI provides an intuitive interface for generating ML models through automated evaluation and optimization. This standalone application integrates seamlessly with Kubeflow pipelines within the Open Data Hub ecosystem.

---

## Quick Start

```bash
# Run from the repository root
pnpm install
cd packages/automl/frontend
pnpm run start:dev
```

---

## Available Scripts

### Development

| Command              | Description                                                   |
| -------------------- | ------------------------------------------------------------- |
| `pnpm install`       | Install workspace dependencies (run from the repository root) |
| `pnpm run start:dev` | Start dev server with hot reload                              |

### Build & Bundle

| Command          | Description                           |
| ---------------- | ------------------------------------- |
| `pnpm run build` | Production build to `dist/` directory |

### Testing

| Command              | Description                                     |
| -------------------- | ----------------------------------------------- |
| `pnpm run test`      | Run all tests (lint, type-check, unit, cypress) |
| `pnpm run test:unit` | Run Jest unit tests                             |
| `pnpm run test:jest` | Run Jest with output                            |
| `pnpm run test:lint` | ESLint & Prettier validation                    |
| `pnpm run test:fix`  | Auto-fix linting and formatting issues          |

### Cypress E2E Testing

| Command                      | Description                            |
| ---------------------------- | -------------------------------------- |
| `pnpm run cypress:open`      | Open Cypress test runner (interactive) |
| `pnpm run cypress:open:mock` | Open Cypress with mock data            |
| `pnpm run cypress:run`       | Run Cypress tests (headless)           |
| `pnpm run cypress:run:mock`  | Run Cypress with mock data (headless)  |
| `pnpm run test:cypress-ci`   | Full CI test suite with server         |

---

## Project Configuration

### Core Configuration Files

```text
automl/frontend/
├── tsconfig.json          # TypeScript compiler options
├── jest.config.js         # Jest testing configuration
├── .eslintrc.cjs         # ESLint rules and plugins
├── .prettierrc           # Code formatting rules
├── babel.config.js       # Babel transpiler config
└── config/
    ├── rspack.dev.js    # Development rspack config
    ├── rspack.prod.js   # Production rspack config
    └── rspack.common.js # Shared rspack config
```

---

## Working with Assets

### Image Assets

**PatternFly assets** - Use the `@assets` alias:

```typescript
import chartIcon from '@assets/images/chart.png';

<img src={chartIcon} alt="Chart visualization" />;
```

**Local app assets** - Use the `~/app` alias:

```typescript
import logo from '~/app/assets/images/automl-logo.png';

<img src={logo} alt="AutoML logo" />;
```

### SVG Images

**Inline SVG:**

```typescript
import icon from '~/app/assets/icons/workflow.svg';

<span dangerouslySetInnerHTML={{ __html: icon }} />;
```

> **⚠️ Security Note**: This pattern is safe only for SVG files imported at build time via rspack. Never use `dangerouslySetInnerHTML` with SVG content from external or user-supplied sources.

**CSS background SVG** (must be in `bgimages/` directory):

```css
.workflow-container {
  background-image: url(./assets/bgimages/pattern.svg);
}
```

> **Note**: SVG files for CSS backgrounds must be in a `bgimages/` directory. This is configured in `rspack.common.js` to differentiate from inline SVG usage.

---

## Styling & CSS

### Custom CSS from Third-Party Packages

When importing CSS from a new npm package, you may encounter rspack errors. Register the package's stylesheet path in `config/stylePaths.js` to enable proper CSS module parsing.

### Theming

The AutoML UI supports theming through environment variables:

```bash
STYLE_THEME=patternfly-theme pnpm run start:dev
```

---

## Code Quality & Tooling

This project maintains high code quality standards through automated tooling:

| Tool           | Purpose                          | Configuration            |
| -------------- | -------------------------------- | ------------------------ |
| **ESLint**     | Code linting & style enforcement | `.eslintrc.cjs`          |
| **Prettier**   | Code formatting                  | `.prettierrc`            |
| **TypeScript** | Static type checking             | `tsconfig.json`          |
| **Jest**       | Unit testing & coverage          | `jest.config.js`         |
| **Cypress**    | E2E testing & component testing  | `src/__tests__/cypress/` |

---

## Architecture Notes

### Module Federation

This application uses Module Federation for:

- Dynamic module loading
- Shared dependencies across micro-frontends
- Runtime integration with the main ODH Dashboard

### Component Library Strategy

- **Primary**: PatternFly components for ODH consistency
- **Secondary**: Material UI for specialized components
- Custom components extend PatternFly patterns

---

## Results Artifact Compatibility

AutoML `model.json` artifacts may include an integer `rank`, where `1` is the
backend-selected top model. The UI uses artifact ranks only when artifact
discovery/loading completes and every loaded model has a unique, contiguous rank
set. Older or malformed artifacts use a
stable optimized-metric fallback without applying `best_model` to leaderboard
ordering. Missing, null, or incomplete rank metadata is recoverable; artifacts
that fail schema validation may be skipped by the artifact loader. Skipped,
duplicate, empty, or failed artifact discovery is surfaced as incomplete results
and does not permit backend ranks to remain authoritative once that state is
settled. During a transient background refresh or partial refresh failure, the UI
may continue displaying the last settled model set and its rank authority while
the refresh state is reported separately.

Time-series artifacts may include `metrics_convention: natural_v1`. Natural-sign
metrics are displayed as exported; unsupported convention strings are preserved
but do not alter fallback direction. Invalid, mixed, or unsupported metadata may
produce a diagnostic warning when fallback ranking is used.
Older artifacts retain their legacy backtest display behavior. All result surfaces,
including summaries, use the deterministic fallback rank when backend ranks are
unavailable; stage-map `best_model` metadata never overrides that rank. A
settled incomplete result set also produces a warning so users know the
displayed leaderboard may not include every trained model. Cached results remain
visible during transient refresh failures; terminal errors without cached data
show the normal error state.

---

## License

Apache-2.0 - See the [LICENSE](../../../LICENSE) file for details.
