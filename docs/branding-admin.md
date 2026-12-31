# Branding for Admins

Use this guide to configure, validate, update, and roll back branding on the RHOAI dashboard and MaaS portal. Limits on branding content are described in [Branding](branding.md).

## Set, Check and Reset a Brand on the Page

The nav item is [not built yet](branding-settings.md#the-branding-page): until then open `/settings/branding` by its address.

1. As a dashboard admin, go to Settings > Branding.
1. Fill in what you want to change: product name, portal name, About text, logos and tab icons. No field is required; what you leave empty shows the default. An empty portal name shows the product name; when both names are empty, the portal keeps its own title. If you upload only one file from a light/dark pair, both themes display that image.
1. For one logo in both themes, keep "Single". For a separate dark logo, select "Dual". Going back to "Single" and saving removes the dark logo.
1. To take a stored logo or icon away, select "Remove" next to it. It is deleted when you save.
1. Save your changes. A message confirms the save. Reload each open page to see the brand on it.
1. To return to the defaults, choose "Reset to default branding" and confirm. That removes the product and portal names, the About text, and every logo and icon.

## SVG Logos from Design Tools

An SVG logo or tab icon must pass the checker described in [Branding: SVG Files](branding-svg-allow-list.md); a refused file has to be exported again.

- A `<style>` block is always refused. Every Adobe Illustrator SVG tested (Illustrator 21.1 to 30.8) carried its styling in one and was refused for it. Saving such a file again in Inkscape keeps the block.
- In Illustrator, File > Export > Export As has a Styling setting under SVG Options ([Illustrator export file format options](https://helpx.adobe.com/illustrator/desktop/save-and-export/export-files-to-different-formats/export-file-format-options-in-illustrator.html)). Styling: Internal CSS writes a `<style>` block, which is refused. Styling: Presentation Attributes writes the styling as attributes instead. An export with Presentation Attributes has not been tested, so it can still be refused: a logo with a clipping mask, for one, can be refused for `a <use> inside a clip path, mask or pattern`.
- Testing showed logos exported from the Figma desktop app with its default SVG export options passing.

## Set a Brand with oc or GitOps

When only the MaaS portal is installed, the Branding UI is not available—set branding through `oc` or GitOps instead. You must define the complete ConfigMap. String fields go under `data`; PNG and ICO files must be in `binaryData`, encoded in base64, and a PNG or ICO file under `data` refuses the brand with `<slot>: must be under binaryData, not data`. An SVG file may be in `binaryData` or, as plain UTF-8 text, in `data`. Logos may be SVG or PNG; tab icons may be SVG, PNG or ICO.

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

- Place the ConfigMap in the dashboard namespace. Substitute real file base64 for every `<base64 ...>` placeholder; keeping placeholders leads to
  `illegal base64 data at input byte 0`.
- A brand ConfigMap labelled `platform.opendatahub.io/part-of: dashboard` or `platform.opendatahub.io/part-of: maas-portal` is
  deleted together with that UI: when the operator removes the dashboard or the MaaS portal, it deletes the ConfigMaps with that label
  in the dashboard namespace.
- The ConfigMap exists only after the first save through the settings API that stores a value or a file, or your own apply. `oc replace` needs it; if absent you see
  `configmaps "dashboard-brand-default" not found`. `oc apply --server-side` creates or updates it.
- Applying the ConfigMap through `oc` or GitOps requires sufficient permissions—yours or the pipeline's—on that object. The
  dashboard-admin role permits saving from the Branding page alone: it does not authorize reading the
  ConfigMap, so users limited to that role cannot use `oc get`, `oc patch`, or client-side `oc apply`.
- Check the result with `oc get configmap dashboard-brand-default -n <namespace> -o yaml`, and as any
  signed-in user with `GET /core-bff/api/v1/branding/config` on the dashboard or
  `GET /maas-portal/api/v1/branding/config` on the portal (the only one of the two when only the portal
  is installed). The body carries the version and state of the core-bff pod that served the call.
- Broken branding never reaches clients. A core-bff that was already serving valid branding keeps doing so; one that starts against invalid stored values uses defaults instead. Either path is logged with the reason.
- To restore default branding, click "Reset to default branding" on the Branding page, or
  `oc replace` with a ConfigMap containing no `data` and no `binaryData` (`oc replace` replaces the entire
  resource). A plain apply drops only keys that earlier applies with the same apply method added, so it cannot
  fully clear branding saved from the page or applied another way. Deleting
  the ConfigMap also shows the default look; the next save through the settings API that stores a value or a file creates it again.
- Maintain one source of truth. When GitOps manages the ConfigMap, change branding in Git rather than through the
  Branding page.
- Keep your apply method consistent. Client-side `oc apply` after branding was created differently does not remove files the new manifest no longer lists, so old logos stay in the brand.

## Large Brands

At six files capped at 128 KiB each, total stored payload is 768 KiB, which keeps acceptable branding under Kubernetes’s 1 MiB ConfigMap limit.

- Client-side `oc apply` records the entire manifest in the `last-applied-configuration` annotation, which may not exceed 262144 bytes (256 KiB). Combined brand files above about
  191 KiB produce `metadata.annotations: Too long: may not be more than 262144 bytes`. The threshold counts all
  files together (each ≤ 128 KiB), not one file alone, and string keys in `data` count toward the total. Running client-side `oc apply` later against resources created another way fails the same way.
- Testing showed `oc apply --server-side` (for create and update), `oc replace`, and `oc create -f` each succeeding with six
  128 KiB files (768 KiB stored).
- Argo CD uses client-side `kubectl apply` by default. The `ServerSideApply=true` sync option
  moves sync to server-side apply, avoiding that annotation—the
  [Argo CD sync options](https://argo-cd.readthedocs.io/en/stable/user-guide/sync-options/#server-side-apply)
  page explains how that works.
