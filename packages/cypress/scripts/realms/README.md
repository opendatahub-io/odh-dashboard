# MaaS OIDC test realms

This is the subset of the MaaS backend test realm needed by the Portal E2E:

- [tenant-a-realm.json](https://github.com/opendatahub-io/models-as-a-service/blob/main/docs/samples/install/keycloak/test-realms/tenant-a-realm.json)

The bundled realm keeps the two Portal users and the `test-client` token mappers.
The setup script generates fresh passwords, adds the test subscription groups,
creates a confidential Portal client, and limits its redirect origins to the
test Portal. Keep the token mappers aligned with the upstream realm.

## The `openshift-ai-maas-portal` realm

[openshift-ai-maas-portal-realm.json](openshift-ai-maas-portal-realm.json) is
the definition of our own realm on a Keycloak outside the test clusters. The
Portal E2E signs in through it on a cluster whose default AITenant uses it, and
reads the organization ID from this file. See
[Use the realm the tenant already has](../README.md#use-the-realm-the-tenant-already-has).

It was made from the
[MaaS `tenant-a` test realm](https://github.com/opendatahub-io/models-as-a-service/blob/129dd820801f130fa8ee22656f2e2c634d232b6a/docs/samples/install/keycloak/test-realms/tenant-a-realm.json).
What differs, and why:

- It keeps only what the Portal sign-in needs: the users `grid_admin` and
  `grid_non_admin`, their group `ai-grid-admins`, and the confidential client
  `maas-consumer-portal` with its six token mappers.
- The client also allows password grants, because the test cleanup
  (`scripts/maas-portal-cleanup.ts`) gets a user token that way.
- Access tokens live 600 seconds instead of 60, because the Portal's sign-in
  proxy refreshes them every 4 minutes by default.
- Both users have a first and last name, which the Portal shows.
- Brute-force protection is off. With it on, Keycloak refuses a login while
  another login for the same user is in progress, and parallel test runs share
  these users. Nothing slows down password guessing, so use long random
  passwords.
- Passwords, the client secret, redirect URIs, and web origins are left out on
  purpose. Set them in the admin console, and never add them or a Keycloak or
  cluster hostname to this repository.

If you change the realm in the admin console, make the same change in this file.

### Set up the realm

1. In the Keycloak admin console, choose **Create realm**, then **Browse**, and
   select the JSON file.
2. In **Realm settings** > **General**, set **Unmanaged Attributes** to **Only
   administrators can write**. Without it, Keycloak 26.3.4 hides the users'
   **Attributes** tab, which holds their organization and role.
3. In **Users**, open each user and set a password in **Credentials**, with
   **Temporary** off. Generate a different password for each user. Never use the
   one published in the upstream MaaS test realm, which has the same user names.
4. In **Clients** > `maas-consumer-portal` > **Credentials**, regenerate the
   client secret.
5. Store the issuer URL, client ID, client secret, and both users' names and
   passwords in the private test variables, under `MAAS_PORTAL_KEYCLOAK` as in
   [test-variables.yml.example](../../test-variables.yml.example).

### Check a sample token

In **Clients** > `maas-consumer-portal` > **Client scopes** > **Evaluate**,
select a user and open the generated access token. Do this for both users:

| Claim             | Expected value                                                  |
| ----------------- | --------------------------------------------------------------- |
| `iss`             | the realm's issuer URL                                          |
| `aud`             | `maas-api`                                                      |
| `azp`             | `maas-consumer-portal`                                          |
| `sub`, `email`    | present                                                         |
| `token_use`       | `access`                                                        |
| `org_id`          | the user's `maasOrganizationId`, the same for both users        |
| `groups`          | `["ai-grid-admins"]`                                            |
| `roles`           | `["admins"]` for `grid_admin`, `["users"]` for `grid_non_admin` |
| `exp` minus `iat` | 600                                                             |

### Register a cluster

This only makes the cluster known to Keycloak. Pointing its AITenant at the realm
(client Secret and `spec.oidc`) is the job of the RHAI-154683 stage. To do it by
hand, follow the
[MaaS external OIDC doc](https://github.com/opendatahub-io/models-as-a-service/blob/129dd820801f130fa8ee22656f2e2c634d232b6a/docs/content/advanced-administration/external-oidc.md).
Name the client Secret `maas-portal-e2e-oidc` and create it in the tenant
namespace. The Portal E2E takes that Secret as the sign that the cluster is set up
for this realm: with it, a wrong setup fails the test instead of skipping it.

1. Read the Portal host from the tenant. Do not use the Dashboard's
   `status.maasPortalUrl`, which is the other entrance.

   ```bash
   oc get aitenant models-as-a-service -n ai-tenants -o jsonpath='{.status.consumerPortal.url}'
   ```

2. In **Clients** > `maas-consumer-portal` > **Settings**, add these values. List
   each cluster and never use `*`.
   - **Valid redirect URIs**: `https://<host>/oauth2/callback`
   - **Web origins**: `https://<host>`

### Rotate a password or the client secret

1. Set the new password (**Temporary** off) or regenerate the client secret, as
   in the setup steps.
2. Put the new value in the private test variables.
3. For the client secret only, also update it on every cluster whose tenant uses
   this realm: the Secret named in the AITenant's `spec.oidc.clientSecretRef`, in
   the tenant namespace. Portal sign-in fails on a cluster that still has the old
   value.

### Remove a cluster

1. Make sure the cluster's AITenant no longer uses this realm as its issuer.
2. Delete the cluster's redirect URI and web origin from the client.
3. Delete the client Secret on the cluster. Anyone who kept a copy can still use
   it, so rotate the client secret if the cluster was not under our control
   afterwards.
