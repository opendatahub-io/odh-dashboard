# Manifests

The Dashboard manifests run on Kustomize. There are three Dashboard deployment bundles:

- Open Data Hub ([`./odh`](./odh))
- Red Hat OpenShift AI, aka RHOAI Self Managed ([`./rhoai`](./rhoai))
- RHAII/XKS ([`./distributions/rhaii`](./distributions/rhaii)); see the
  [RHAII/XKS operator guide](../docs/dashboard-operator-xks.md) for Gateway
  prerequisites and lifecycle behavior.

Each deployment type will have a `params.env` file where the Operator can inject values for us to use. For documentation of parameters that are injected as environment variables (e.g. `gateway-domain` → `GATEWAY_DOMAIN`), see [Dashboard environment variables](../docs/dashboard-environment-variables.md).

## The "How" Of Manifests

A common inquiry from the developers working on the Dashboard repo is "how" do these manifests impact installations and what happens during the varying states the given Dashboard component on a cluster goes through; eg. Upgrades, fresh installations, and how does it all work.

A couple key points to get out of the way first:
1. There are multiple "types" of manifest files (specifics can be found in [this ADR](https://github.com/opendatahub-io/architecture-decision-records/blob/main/architecture-decision-records/operator/ODH-ADR-Operator-0008-resources-lifecycle.md))
    * **Unmanaged** (Rare) -- An "install once" mentality; gets onto a cluster but after that it's a user-resource (never to be managed by us again)
    * **Fully Managed** (Very Common) -- Part of the ecosystem of the Dashboard; upgrades, user-changes, and effectively anything you do to the resources on the cluster should result in the Operator setting it back to what is in the manifest file -- this is the most desired state for most of our manifests
    * **Partially Managed** (Rare) -- Some resources, such as the [Dashboard Deployment](./base/deployment.yaml), allow overrides to replica count and resource requests or limits. See [Dashboard Operator controller behavior](../docs/dashboard-operator-operations.md#controller-behavior) for how the management annotation controls restoration on OpenShift.
2. The entirety of the `manifests` folder is not installed _ever_ -- a subset of it is based on which "deployment type" you choose

With those said, the key takeaways from this section are:
* The `manifests` folder speaks more to how we show up on a cluster -- not how we update with it
* There are some **Unmanaged** resources that need to be treated very softly as once a customer has it installed, we need external help to address it
    * Dashboard team does not have a mechanism inside our wheelhouse to update an **Unmanaged** file; the Operator team has an upgrade script that needs to be involved if we have critical changes needed
    * The [RHOAI OdhDashboardConfig](rhoai/odhdashboardconfig/README.md) is the most common friction point
* Currently, the Dashboard has no mechanism to create or manage partially managed resources - this functionality is controlled by the Operator. The Dashboard can only support and interact with such resources as defined by the Operator's management model.

## Adding/Modifying Manifests

Rules for keeping the manifest files in a sane order:

1. When adding a new type of thing, always make it have its own folder; be sure to add the reference to the parent folder's `kustomziation.yaml` (if applicable)
2. When adding to a preexisting folder, be sure to add it to the root `kustomization.yaml` in that folder
3. Do not reference "a file" (has an extension) inside another folder. Reference other folders, which will pick up the `kustomization.yaml` inside that folder; those `kustomization.yaml` files should reference sibling files
4. Folders matter -- see the README in each for more details

## Installation (ODH)

You can use the `kustomize` tool to process the manifest for the `oc apply` command.

```markdown
# Set the namespace in the manifest where you want to deploy the dashboard
kustomize edit set namespace <DESTINATION NAMESPACE>
kustomize build odh | oc apply -f -
```

On OpenShift, also let the Dashboard read the `console-config` ConfigMap, which it uses for cluster branding. These commands grant `get` on that one ConfigMap in `openshift-console` to the `odh-dashboard` service account:

```markdown
oc create role odh-dashboard-console-config --namespace=openshift-console \
  --verb=get --resource=configmaps --resource-name=console-config
oc create rolebinding odh-dashboard-console-config --namespace=openshift-console \
  --role=odh-dashboard-console-config \
  --serviceaccount=<DESTINATION NAMESPACE>:odh-dashboard
```

## Testing Changes

One way to test changes locally is to generate the full structure before your changes, and then again after your changes. Do this from the `/manifests` folder to make use of the git-ignore file.

Before:
```markdown
# Generate the files before your changes for a baseline
kustomize build rhoai > before-rhoai-test.yaml
kustomize build odh > before-odh-test.yaml
kustomize build distributions/rhaii > before-rhaii-test.yaml
```

After:
```markdown
# Generate the files after your changes
kustomize build rhoai > after-rhoai-test.yaml
kustomize build odh > after-odh-test.yaml
kustomize build distributions/rhaii > after-rhaii-test.yaml

# Generate the diff between the two
git diff --no-index before-rhoai-test.yaml after-rhoai-test.yaml > output-rhoai.diff
git diff --no-index before-odh-test.yaml after-odh-test.yaml > output-odh.diff
git diff --no-index before-rhaii-test.yaml after-rhaii-test.yaml > output-rhaii.diff
```

Viewing the diffs will help you understand what changed.

## Automated Validation

The repository includes two GitHub Actions workflows that validate manifest changes:

- `.github/workflows/validate-kustomize.yml` builds every deployment type with Kustomize in parallel:
  - RHOAI (`manifests/rhoai`)
  - ODH (`manifests/odh`)
- `.github/workflows/kube-linter.yml` renders each controller-selected deployment context and runs the pinned kube-linter policy against it. The contexts include core, modules, observability, MaaS Portal, the XKS/RHAII bundle, and the operator install paths.

Dashboard-operator manifest tests also validate the RHAII bundle's Gateway parameters.

Run the enforcing lint suite locally from the repository root with `make lint-manifests`. `make print-lint-profiles` lists every profile, the profile registry and per-profile targets live in `hack/lint-manifests.mk`, and the namespace-aware overlays live in `hack/lint-manifests/profiles/`. The engine's failure-path regression tests run with `make test-lint-manifests`.

The Dashboard-specific rationale for every check in `.kube-linter.yaml`, including the manifest kinds it scopes to, checked-in examples, and known limitations, is recorded in [`docs/kube-linter-check-selection.md`](../docs/kube-linter-check-selection.md).

This validation ensures that manifest changes neither break Kustomize rendering nor introduce policy findings before they merge. If a profile fails, run the same command from `hack/lint-manifests.mk` locally to reproduce it.
