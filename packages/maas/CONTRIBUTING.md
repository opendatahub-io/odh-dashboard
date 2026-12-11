[frontend requirements]: ./frontend/docs/dev-setup.md#requirements
[BFF requirements]: ./bff/README.md#pre-requisites
[frontend dev setup]: ./frontend/docs/dev-setup.md#development
[BFF dev setup]: ./bff/README.md#development
[issue]: https://github.com/opendatahub-io/odh-dashboard/issues/new/choose
[contributing guidelines]: ../../CONTRIBUTING.md

# Contributing

Individual bug fixes are welcome. Please open an [issue] to track the fix you are planning to implement. If you are unsure how best to solve it, start by opening the issue and note your desire to contribute.
We have [contributing guidelines] available for you to follow.

## Requirements

To review the requirements, please refer to:

- [Frontend requirements]
- [BFF requirements]

## Set Up

### Development

To run the federated development environment first make sure you have the latest install in the root and the `maas` package:

From the root of the repo:

```shell
pnpm install
cd packages/maas
make dev-install-dependencies
```

Then to run the development server if you are properly logged into a cluster:

1. Open a terminal in the root of odh-dashboard

```shell
pnpm run dev
```

2. Open a second terminal in the `packages/maas` directory

```shell
make dev-start-federated
```

Alternatively to run in mock mode run the following from the `packages/maas` directory

```shell
make dev-start-mock-federated
```

#### `MAAS_API_URL` auto-detection

The `dev-start-federated`, `dev-bff-federated`, and `dev-bff-e2e-cluster` targets need a `MAAS_API_URL` to connect to the MaaS API. If you don't set one, the Makefile will auto-detect it by querying your cluster's ingress domain:

```shell
oc get ingresses.config.openshift.io cluster -o jsonpath='{.spec.domain}'
```

The resulting URL is `https://maas.<CLUSTER_DOMAIN>/maas-api` (HTTPS is required; ingress redirects HTTP and breaks POST passthrough such as `api-keys/search`). For this to work you must be logged into the cluster (`oc login`).

You can also set the URL explicitly via environment variable or `.env.local`:

```shell
# environment variable
MAAS_API_URL=https://maas.apps.my-cluster.example.com/maas-api make dev-start-federated

# or in .env.local
MAAS_API_URL=https://maas.apps.my-cluster.example.com/maas-api
```

When the BFF runs **in-cluster** without `MAAS_API_URL`, it locates the internal `maas-api` Service from the cluster `DataScienceCluster` product type (`status.release.name` → `odh-ai-gateway-infra` or `redhat-ai-gateway-infra`), falling back to `redhat-ai-gateway-infra` if DSC is unavailable. It then calls `GET /v1/tenants` (service account auth), selects the tenant whose gateway name is `maas-default-gateway`, and uses `gateway.externalUrl + /maas-api` as the passthrough base URL. Optional overrides: `MAAS_API_INTERNAL_URL`, `MAAS_API_NAMESPACE`. If `maas-api` is absent or discovery fails, the BFF starts anyway (degraded): routes that call maas-api return `503`, and discovery retries in the background until the service becomes available. When the BFF runs outside the cluster (e.g. the e2e CI runner or local development with an `oc login` session), discovery falls back to the local kubeconfig's bearer token, and in `DEV_MODE=true` it also reaches the internal `maas-api` Service through a port-forward over the Kubernetes API (the eval-hub `PortForwardManager` pattern), because `*.svc.cluster.local` is not reachable from outside the cluster — the request still exercises the Service and namespace lookup, and TLS is validated against the original Service hostname. The e2e `@MaaSCI` CI job uses this path (`MAAS_BFF_DISCOVERY=true` in `packages/maas/Makefile`): if discovery fails the BFF starts degraded like the product and keeps retrying in the background, while the workflow's verify step greps the teed BFF log for the discovery result so a regression fails CI (RHAI-50079).

### Kubernetes Deployment

For an in-depth guide on how to deploy the Mod Arch UI, please refer to the [local kubernetes deployment](./docs/local-deployment-guide.md) documentation.

To quickly enable the Mod Arch UI in your Kind cluster, you can use the following command:

```shell
make kind-deployment
```

## Debugging and Testing

See [frontend testing guidelines](frontend/docs/testing.md) for testing the frontend.
