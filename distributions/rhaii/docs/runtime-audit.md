# RHAII Production Runtime Audit

The audit uses the production Rspack configuration from the [RHAII image build](../Dockerfile). The [distribution manifest](../distribution.yaml) registers the deployment-only Model Serving entry point before LLM-d. Rspack can still split the static composition into lazy chunks.

## Run the Audit

From `distributions/rhaii`, with workspace dependencies installed:

```bash
pnpm run check:runtime-boundary
```

The CI unit-test job runs this check. The command rejects `RHAII_TILT_FIXTURES=true` and fails if the build emits forbidden modules, an external runtime module, or a federation remote entry. Run `pnpm run audit:runtime` to collect forbidden-module findings without failing on the findings themselves. Build failures, remote entry assets, and incomplete statistics fail both commands.

The audit writes ignored artifacts under `dist/runtime-audit/`:

| Artifact | Contents |
| --- | --- |
| `assets/` | Production build output and source maps |
| `stats.json` | Complete Rspack module, reason, and chunk statistics |
| `report.json` | Module ownership, chunk membership, violations, importer paths, and build metadata |
| `report.md` | Human-readable counts and example importer paths |

The report records the source revision, whether the working tree was dirty, the build hash, and the Rspack version. Use a clean checkout of the revision under review for reproducible evidence. The command clears the previous reports before building.

## What the Check Measures

The audit checks emitted initial and lazy chunks, including modules inside concatenated modules. Build dependencies and erased type imports stay outside the check unless code from them reaches an emitted chunk.

The forbidden owners are `frontend/` (`@odh-dashboard/internal`) and `packages/kserve/` (`@odh-dashboard/kserve`). The same boundary applies to workspaces resolved through `node_modules`. The image builder still installs KServe to satisfy LLM-d's declared workspace dependency.

Each violation identifies the affected chunks and, when Rspack records an active route from an entry, a shortest importer path. Chunk membership remains evidence of emission when there is no recorded entry path. Counts represent bundler module instances, including loader variants.

## Runtime Qualification

Compare the production browser's code requests on direct navigation, refresh, and lazy deployment routes with the build inventory. Check the registered contributions for the deployment-only profile, including the exclusion of Model Registry, Model Catalog, runtime-image installation, and deployment settings.

Use the production AKS image to qualify authentication, authorized namespace discovery, permissions, and the deployment lifecycle. The [host service inventory](host-service-inventory.md) describes the API dependencies to check alongside the browser trace. The [follow-up notes](runtime-audit-baseline.md) describe using the artifact when a dependency changes.
