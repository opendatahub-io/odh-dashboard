# Embedded Component Test Page

Use the local dashboard page at `/data-connect-hub/embedded-test-page` to exercise both the [connection selector](embeddable-connection-selector.md) and [connection wizard](embeddable-create-connection-wizard.md) against the running DCH BFF.

## Running The Page

1. Start the main dashboard host and the DCH BFF and federated frontend with your usual local development commands.
2. Enable the dashboard's `dataConnectHub` feature flag.
3. Open `http://localhost:4010/data-connect-hub/embedded-test-page`, adjusting the host port if needed.
4. Select a project. The page fetches projects from the DCH BFF and initially selects the dashboard's active project if it is in that list, otherwise the first available project.

The page runs inside the dashboard host so the embedded components use its feature flags and access-review services. The project dropdown uses `GET /data-connect-hub/api/v1/namespaces` and displays loading, error, and empty-list states. Open it on the host port rather than directly on the DCH frontend port.

## Trying The Components

- Click the connection selector's toggle, then search and select an existing connection. The menu closes after selection, and the selected connection name appears in the toggle and below it.
- Use **Create connection** to open the embedded wizard. Closing it keeps the wizard loader mounted so its notifications remain visible.
- Successfully creating a connection selects it and refreshes the selector's list.
- Use **Refresh connections** to fetch changes made elsewhere.
- Switching projects clears the selected connection, closes the wizard, and starts fresh component sessions for the new namespace.

The page uses the public embedding loaders and the same BFF requests and permission checks as other consumers. Creating a connection persists it in the configured backend.

## Availability

The route is registered only when the DCH frontend is built in development mode and the browser hostname is `localhost`, `127.0.0.1`, or `[::1]`. It also requires the DCH feature flag.

Production builds omit the route and its page import. The page uses the normal DCH route-extension mechanism and needs no separate Rspack configuration or development server.
