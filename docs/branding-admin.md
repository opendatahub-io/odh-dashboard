# Branding for Admins

This guide covers setting, verifying, changing, and restoring branding for the RHOAI dashboard and MaaS portal. Constraints on what branding may contain appear in [Branding](branding.md).

## Set, Check and Reset a Brand on the Page

1. As a dashboard admin, go to Settings > Branding.
1. Supply the product name and optionally portal name and About copy. Pick logos and tab icons. Supplying just one logo from a light/dark pair causes both themes to use that image.
1. Save. Status on the page reflects the brand (Live, Loading, Invalid or None). Refresh to view the brand locally; other routes pick it up after you refresh them too.
1. Restore the default appearance with reset, then confirm. That clears names, About text, and all logos and icons.

## Set a Brand with oc or GitOps

If only the MaaS portal is running and the dashboard is not installed, Branding UI is unavailable—configure branding with `oc` or GitOps instead. The ConfigMap must be written in full. Put string values in `data`; put file payloads in `binaryData`, base64-encoded.

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: dashboard-brand-default
  namespace: opendatahub # redhat-ods-applications on RHOAI
data:
  productName: Example AI Cloud
  portalName: Example Model Portal
  aboutText: |-
    Example AI Cloud is the AI platform for Example teams.
    Contact the platform team for access.
binaryData:
  logo-light.png: <base64 of the light logo, a PNG file>
  logo-dark.png: <base64 of the dark logo, a PNG file>
  favicon.ico: <base64 of the tab icon, an ICO file>
```

- The ConfigMap lives in the dashboard namespace. Swap every `<base64 ...>` placeholder for actual file base64; leaving placeholders yields
  `illegal base64 data at input byte 0`.
- dashboard-operator provisions an empty ConfigMap. `oc replace` requires that object; without it you get
  `configmaps "dashboard-brand-default" not found`. If it is missing, run `oc create` or `oc apply --server-side` first.
- `oc create configmap` can assemble the same resource from files: `--from-literal=productName='Example AI Cloud'`, `--from-file=logo-light.png=./light.png`. Pipe `--dry-run=client -o yaml | oc replace -f -` to replace the entire ConfigMap.
- Verify with `oc get configmap dashboard-brand-default -n <namespace> -o yaml`, and with
  `GET /core-bff/api/v1/branding/config` for any authenticated user—the response includes version and state from the
  core-bff instance that handled the request.
- Invalid branding is withheld from clients. A core-bff already running with good branding keeps serving it; a core-bff that boots against bad stored branding falls back to defaults. Both log the cause; Branding UI shows Invalid and the message.
- To go back to the default look, use "Reset to default branding" on the Branding page, or
  `oc replace` a ConfigMap that has neither `data` nor `binaryData` (`oc replace` swaps the whole
  object). An apply removes only the keys that the same apply method set before, so it does not
  reset a brand saved from the page or written the other way. Avoid deleting
  the object: dashboard-operator recreates it empty, and meanwhile saving from the page reports that the
  brand ConfigMap is missing.
- Choose a single source of truth. If GitOps owns the ConfigMap, edit branding there rather than on the
  Branding page.
- Stick to one apply style. Client-side `oc apply` after the brand was written another way does not
  remove files the new manifest no longer lists, so old logos stay in the brand.

## Large Brands

With six files at the 128 KiB cap, stored size reaches 768 KiB, so compliant branding remains below Kubernetes’s 1 MiB ConfigMap ceiling.

- Client-side `oc apply` stores the full manifest in the `last-applied-configuration` annotation, capped at 262144 bytes (256 KiB). Brand assets totaling more than roughly
  191 KiB trigger `metadata.annotations: Too long: may not be more than 262144 bytes`. The limit applies to the sum of
  files (each ≤ 128 KiB), not a single asset, and text keys contribute as well. Client-side `oc apply` later on resources created differently hits the same error.
- `oc apply --server-side` (to create and to update), `oc replace` and `oc create -f` were each run with six
  128 KiB files (768 KiB stored); all succeeded.
- Argo CD defaults to client-side `kubectl apply`. Enabling the `ServerSideApply=true` sync option
  switches to server-side apply, which skips that annotation—the
  [Argo CD sync options](https://argo-cd.readthedocs.io/en/stable/user-guide/sync-options/#server-side-apply)
  page describes the behavior.
