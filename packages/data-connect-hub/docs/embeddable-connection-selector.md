# Embeddable Connection Selector

Use the Data Connect Hub (DCH) connection selector to select an existing connection from another dashboard package. It renders a PatternFly menu with a search input and reports the selected connection to the consumer.

For connection creation, use the [Embeddable Connection Wizard](embeddable-create-connection-wizard.md).

## Prerequisites

- Enable the `dataConnectHub` dashboard feature.
- Deploy DCH and make its BFF reachable through `/data-connect-hub`.
- Grant the user `get` permission on `data-connections` in the target namespace, matching the BFF's connections endpoint.
- Add `@odh-dashboard/data-connect-hub` as a `workspace:*` dependency of the consuming package.

## Consumer Integration

Import the public loader. It registers the DCH Module Federation remote and supplies loading, availability, and remote error handling.

```tsx
import React from 'react';
import EmbeddableConnectionSelector from '@odh-dashboard/data-connect-hub/EmbeddableConnectionSelector';
import type { DchConnection } from '@odh-dashboard/data-connect-hub/types';

const ConnectionPicker: React.FC<{ namespace: string }> = ({ namespace }) => {
  const [selectedConnection, setSelectedConnection] = React.useState<DchConnection>();

  return (
    <EmbeddableConnectionSelector
      namespace={namespace}
      selectedConnectionId={selectedConnection?.metadata.id}
      onSelect={(connection) => setSelectedConnection(connection)}
    />
  );
};

export default ConnectionPicker;
```

The selector renders a PatternFly `MenuToggle` and starts collapsed. The user opens it to search and choose a connection. Selecting an item calls `onSelect(connection, namespace)`, closes the menu, and returns focus to the toggle. The consumer owns the selected connection and updates `selectedConnectionId` to display its selection in the toggle.

When the consumer changes projects, clear its selected connection or store selections by namespace. The selector clears its own search and fetched connections, but does not change consumer-owned selection state. Keying `ConnectionPicker` by namespace also resets the selection state in this example.

The component owns its toggle, menu, and open state. Consumers do not provide a container or control visibility. Escape, Tab, clicking outside, clicking the toggle again, or selecting a connection closes the menu. Closing clears the search; opening focuses the search input.

## Component Contract

Import `EmbeddableConnectionSelectorProps`, `ConnectionSelectorAvailability`, and `DchConnection` from `@odh-dashboard/data-connect-hub/types`.

| Prop                   | Type                                                     | Default             | Description                                                                                                                                                                                                                                                    |
| ---------------------- | -------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `namespace`            | `string`                                                 | Required            | Namespace from which to list connections. When the feature is enabled and the remote loads successfully, an empty string displays a project-selection prompt without fetching connections. Feature or remote failures render the unavailable fallback instead. |
| `selectedConnectionId` | `string`                                                 | `undefined`         | Marks the matching connection ID as selected. Selection is controlled by the consumer.                                                                                                                                                                         |
| `onSelect`             | `(connection: DchConnection, namespace: string) => void` | `undefined`         | Receives the selected connection and its namespace. The selector does not await the callback or handle callback errors.                                                                                                                                        |
| `unavailableFallback`  | `ReactNode`                                              | Inline danger alert | Replaces the selector when feature, remote, permission, or backend availability checks fail.                                                                                                                                                                   |
| `onAvailabilityChange` | `(availability: ConnectionSelectorAvailability) => void` | `undefined`         | Receives availability updates while the selector is mounted.                                                                                                                                                                                                   |

## Availability and Fallbacks

For a non-empty namespace, the public loader and federated component:

1. Check the `plugin-data-connect-hub` area, including the `dataConnectHub` feature flag.
2. Register the `dataConnectHub` remote and load `dataConnectHub/EmbeddableConnectionSelector` through `/_mf/dataConnectHub/remoteEntry.js`.
3. Check `get` permission on `data-connections` in the supplied namespace.
4. Call `GET /data-connect-hub/healthcheck/backend` and require a `204` response.
5. Render the selector toggle and fetch connections. The menu opens when the user activates the toggle.

Availability checks display a spinner. A failed check renders `unavailableFallback`, or the default inline alert if no fallback is supplied.

```ts
type ConnectionSelectorAvailability =
  | { status: 'checking' }
  | { status: 'available' }
  | {
      status: 'unavailable';
      reason: 'feature-flag' | 'remote' | 'backend' | 'permissions';
    };
```

`available` means the availability checks passed. The connections request has its own loading and error states; a failure of that request displays an error inside the menu rather than changing availability or rendering the fallback.

With an empty namespace, availability remains `checking` and the project-selection prompt is shown only when the feature is enabled and the remote loads successfully. A disabled feature or a remote loading or rendering failure reports `unavailable` with reason `feature-flag` or `remote` and renders the unavailable fallback instead.

## Connections and Search

- The menu uses the existing DCH API client to call `GET /data-connect-hub/api/v1/connections?namespace={namespace}`.
- Each item displays `connection.resource.name` and uses `connection.metadata.id` as its identity.
- Search matches substrings of the connection name without case sensitivity. Leading and trailing search whitespace is ignored.
- Filtering and clearing the search operate on the fetched list without additional BFF requests.
- Search stays visible while connections load or the connections request reports an error.
- An empty list displays **No connections available**. A search with no matches displays **No connections found**.
- Connections are fetched when the selector mounts, without polling. Closing and reopening the menu retains the list. Changing namespaces or remounting the selector starts a fresh session and fetches again.
- Namespace changes reset the search and remove the previous namespace's connections immediately. Pending requests are cancelled so their results cannot populate the new menu.

## Troubleshooting

| Symptom                                  | Check                                                                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `reason: 'feature-flag'`                 | Enable the `dataConnectHub` dashboard feature.                                                                   |
| `reason: 'remote'`                       | Verify the DCH remote entry and selector export are reachable through the dashboard host.                        |
| `reason: 'permissions'`                  | Grant `get` permission on `data-connections` in the supplied namespace.                                          |
| `reason: 'backend'`                      | Verify the backend-health endpoint and upstream DCH service.                                                     |
| **Unable to load connections**           | Inspect the connections request and its inline error. Availability checks can succeed before this request fails. |
| A clicked item is not marked as selected | Update the consumer's `selectedConnectionId` from `onSelect`.                                                    |
| A newly created connection is missing    | Use **Refresh connections** on the local test page, or remount the selector to fetch the list again.             |
