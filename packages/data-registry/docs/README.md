# Data Registry Dashboard Documentation

The Dashboard package provides the Data Registry UI and its Go BFF. The registry
API and its metadata store run separately on the cluster.

## Use the Dashboard

Open **AI Hub → Data**, select a project, and browse its collections and
assets. Registration stores metadata and an optional connection reference;
the data stays in its source. Follow the [customer walkthrough](https://github.com/red-hat-data-services/red-hat-ai-examples/tree/main/examples/data-registry)
for asset registration, notebook access, and sharing.

The **Global data assets** view shows read-only assets from the saved source
project. Discovery authenticates the caller and reads the saved project with the
BFF service account; catalog viewers do not need direct access to the selection
ConfigMap. Their caller token still needs the existing source-project Data
Registry read access to retrieve assets. The module's current ClusterRole grants
its service account ConfigMap `get`, `list`, and `watch`; discovery reads only
the named selection ConfigMap, and this change adds no RBAC grant.

Non-admin local project views wait for discovery before mounting project-scoped
requests. If discovery is unavailable, the UI shows a retryable warning and
keeps local requests available under the caller's existing permissions.

The Settings dropdown uses the Dashboard's ProjectsContext, which contains
caller-visible Active Projects. The BFF still validates a selected Project
server-side before writing the ConfigMap: the caller needs `get`, `update`, and
`patch` on the selection ConfigMap and permission to list Projects through the
cluster-scoped OpenShift Project API (`project.openshift.io/v1/projects`). The
UI warns when the saved project is no longer in the caller's available project
list; it does not create projects or change asset permissions.

## Develop or Deploy

| Goal                                                  | Start here                                                                                                                                                              |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Develop the UI without a cluster                      | [Development setup](dev-setup.md) and [mocked tests](testing.md)                                                                                                        |
| Run the dashboard locally against an existing cluster | [Local dashboard integration](environment-setup.md)                                                                                                                     |
| Enable the backend and dashboard on RHOAI 3.6         | [Cluster configuration walkthrough](https://github.com/red-hat-data-services/red-hat-ai-examples/blob/main/examples/data-registry/01-configure-data-registry/README.md) |

Local integration and cluster deployment both use the federated UI. Standalone
mode is for package development; it does not describe where the backend runs.
Standalone mode has no host-provided administrator identity, so admin-only
Settings controls are unavailable there.

## Reference

- [Architecture](architecture.md) — Dashboard, BFF, and registry request flow.
- [Environment variables](env-variables.md) — local UI and BFF configuration.
- [Testing](testing.md) — frontend, BFF, contract, and Cypress checks.
- [Data Registry API guide](https://github.com/opendatahub-io/data-registry/tree/main/docs/user-guide) and [OpenAPI contract](https://github.com/opendatahub-io/data-registry/blob/main/api-contract/data-registry-api.yaml) — direct API use, authentication, authorization, and schemas.
