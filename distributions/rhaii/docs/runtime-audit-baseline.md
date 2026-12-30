# RHAII Runtime Audit Follow-up

Use the [strict production audit](runtime-audit.md) to measure the static RHAII build. Compare the identities and importer paths of any violations across revisions. Equal counts can hide a newly introduced forbidden module.

## Runtime Qualification

Record the source revision and immutable image digest with the production browser request trace. Verify that the supported deployment journey on AKS uses the Kubernetes and serving prerequisites documented in the [host service inventory](host-service-inventory.md).
