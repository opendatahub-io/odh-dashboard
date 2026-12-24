# Embeddable Components

Data Connect Hub (DCH) exposes components that other dashboard features can embed to create or select connections within their own workflows. DCH owns the connection UI and BFF requests; the consuming feature supplies a namespace and handles callbacks to update its own state.

## Available Components

| Component                      | Use Case                                                               | Guide                                                           |
| ------------------------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| `EmbeddableConnectionWizard`   | Create a connection through an embedded wizard.                        | [Integration and props](embeddable-create-connection-wizard.md) |
| `EmbeddableConnectionSelector` | Select an existing connection from a menu with local search filtering. | [Integration and props](embeddable-connection-selector.md)      |

## Integration Model

- Add `@odh-dashboard/data-connect-hub` as a workspace dependency and import the component from its public package export.
- Import shared props and connection types from `@odh-dashboard/data-connect-hub/types`.
- The public loaders register and load the DCH Module Federation remote, check feature, permission, and backend availability, and support a consumer-provided fallback.
- Run components inside the dashboard host to use its feature flags and access-review services. Enable `dataConnectHub` and make the DCH BFF reachable through the host.
- The connection selector manages its own menu visibility; the user opens it through its toggle. The consumer owns selection state and controls when the connection wizard is open. Use the component callbacks to connect DCH actions to the surrounding workflow.

The individual guides cover examples, required permissions, props, callbacks, and error states.

## Local Development

Use the [Embedded Component Test Page](embedded-test-page.md) to try both components against the running DCH BFF using the normal local dashboard and DCH servers.

The page is available at `http://localhost:4010/data-connect-hub/embedded-test-page` in development builds on loopback hostnames. It includes project selection, the connection selector, and a button to open the connection wizard.
