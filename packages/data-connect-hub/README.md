# Data Connect Hub UI

## Overview

The Data Connect Hub UI is a standalone web app for Data Connect Hub. In this repository, you will find the frontend and backend for the Data Connect Hub UI.

## Contributing

You can check the [contributing guidelines] for more information on how to contribute to the Data Connect Hub UI.

## Quick Install

Bootstrap a fresh copy of this starter without cloning the repo by using the published CLI:

```bash
pnpm dlx mod-arch-installer my-module --flavor default
```

See [`docs/install.md`](./docs/install.md) for all CLI options and details about the PatternFly-first default flavor.

## OpenAPI Specification

You can find the OpenAPI specification for the Data Connect Hub UI in the [openapi](./api/openapi) directory.

## Targeted environments

There are two main deployment modes that the Data Connect Hub UI supports:

1. **Standalone**: This is the default environment for local development. The UI is served by the BFF and the BFF is responsible for serving the API requests. The BFF exposes a `/namespaces` endpoint that returns the namespaces available to the authenticated user; if cluster-wide Namespace listing is forbidden, it falls back to the user's accessible OpenShift Projects.

2. **Federated**: This is the environment where the UI is served as a micro-frontend and integrated with a host application.

## Project Selection

Data Connect Hub supports both the shared Unified Project Selector (UPS) and the existing local project selector.

### When UPS is enabled

- The dashboard's shared project is used for project-scoped Data Connect Hub pages.
- A valid `?project=<namespace>` query parameter takes precedence when opening a deep link.
- Changing projects updates the `project` query parameter while keeping the current Data Connect Hub section or returning to its corresponding listing page from a detail route.
- Invalid project URLs show a recovery state where you can choose an accessible project. Selecting a project replaces the invalid URL rather than adding another browser-history entry.
- Project-scoped content is remounted after a project change so data from the previous project is not reused.

### When UPS is disabled

- Data Connect Hub uses its local project selector and existing preferred-project persistence.
- The local selector keeps the `project` query parameter synchronized with the selected project.
- Existing connection types, connections, and detail routes continue to work without the shared dashboard project context.

## Environment Variables

The following environment variables are used to configure the deployment and development environment for the Data Connect Hub UI. These variables should be defined in a `.env.local` file in the `clients/ui` directory of the project. **This values will affect the build and push commands**.

### `CONTAINER_TOOL`

- **Description**: Specifies the container tool to be used for building and running containers.
- **Default Value**: `docker`
- **Possible Values**: `docker`, `podman`, etc.
- **Example**: `CONTAINER_TOOL=docker`

### `IMG_UI`

- **Description**: Specifies the image name and tag for the UI (with BFF).
- **Default Value**: `ghcr.io/your-org/data-connect-hub/ui:latest`
- **Example**: `IMG_UI=ghcr.io/your-org/data-connect-hub/ui:latest`

### `IMG_UI_STANDALONE`

- **Description**: Specifies the image name and tag for the UI (with BFF) in **standalone mode**, used for local kind deployment.
- **Default Value**: `ghcr.io/your-org/data-connect-hub/ui-standalone:latest`
- **Example**: `IMG_UI_STANDALONE=ghcr.io/your-org/data-connect-hub/ui-standalone:latest`

### `IMG_UI_FEDERATED`

- **Description**: Specifies the image name and tag for the UI (with BFF) in **federated mode**, used for federated mode outside kubeflow.
- **Default Value**: `ghcr.io/your-org/data-connect-hub/ui-federated:latest`
- **Example**: `IMG_UI_FEDERATED=ghcr.io/your-org/data-connect-hub/ui-federated:latest`

### `PLATFORM`

- **Description**: Specifies the platform for a **docker buildx** build.
- **Default Value**: `linux/amd64`
- **Example**: `PLATFORM=linux/amd64`

### `DEPLOYMENT_MODE`

- **Description**: Specifies the deployment mode for the UI.
- **Default Value**: `standalone`
- **Note**: This variable is used to determine how the UI is built and deployed.
- **Possible Values**: `standalone`, `federated`
- **Example**: `DEPLOYMENT_MODE=standalone`

### `STYLE_THEME`

- **Description**: Specifies the theme/styling framework to be used for the UI.
- **Default Value**: `patternfly-theme`
- **Possible Values**: `patternfly-theme`
- **Example**: `STYLE_THEME=patternfly-theme`

### Example `.env.local` File

Here is an example of what your `.env.local` file might look like:

```shell
CONTAINER_TOOL=docker
IMG_UI=quay.io/<personal-registry>/data-connect-hub-ui:latest
IMG_UI_STANDALONE=quay.io/<personal-registry>/data-connect-hub-ui-standalone:latest
PLATFORM=linux/amd64
```

## Build and Push Commands

The following Makefile targets are used to build and push the Docker images the UI images. These targets utilize the environment variables defined in the `.env.local` file.

### Build Commands

- **`docker-build`**: Builds the Docker image for the UI platform.
  - Command: `make docker-build`
  - This command uses the `CONTAINER_TOOL` and `IMG_UI` environment variables to push the image.

- **`docker-buildx`**: Builds the Docker image with buildX for multiarch support.
  - Command: `make docker-buildx`
  - This command uses the `CONTAINER_TOOL` and `IMG_UI` environment variables to push the image.

- **`docker-build-standalone`**: Builds the Docker image for the UI platform **in standalone mode**.
  - Command: `make docker-build-standalone`
  - This command uses the `CONTAINER_TOOL` and `IMG_UI_STANDALONE` environment variables to push the image.

- **`docker-buildx-standalone`**: Builds the Docker image with buildX for multiarch support **in standalone mode**.
  - Command: `make docker-buildx-standalone`
  - This command uses the `CONTAINER_TOOL` and `IMG_UI_STANDALONE` environment variables to push the image.

### Push Commands

- **`docker-push`**: Pushes the Docker image for the UI service to the container registry.
  - Command: `make docker-push`
  - This command uses the `CONTAINER_TOOL` and `IMG_UI` environment variables to push the image.

- **`docker-push-standalone`**: Pushes the Docker image for the UI service to the container registry **in standalone mode**.
  - Command: `make docker-push-standalone`
  - This command uses the `CONTAINER_TOOL` and `IMG_UI_STANDALONE` environment variables to push the image.

## Deployments

For more information on how to deploy the Data Connect Hub UI, please refer to the [Mod arch UI] documentation.

[Mod arch UI]: ./docs/README.md
[contributing guidelines]: ./CONTRIBUTING.md
