# MaaS test realms (pinned)

These files are identical to the models-as-a-service Keycloak test realm exports
from repository `opendatahub-io/models-as-a-service`, pinned at commit
`129dd820801f130fa8ee22656f2e2c634d232b6a`:

- [tenant-a-realm.json](https://github.com/opendatahub-io/models-as-a-service/blob/129dd820801f130fa8ee22656f2e2c634d232b6a/docs/samples/install/keycloak/test-realms/tenant-a-realm.json)
- [tenant-b-realm.json](https://github.com/opendatahub-io/models-as-a-service/blob/129dd820801f130fa8ee22656f2e2c634d232b6a/docs/samples/install/keycloak/test-realms/tenant-b-realm.json)

Running `maas-portal-shared-environment.sh ensure` loads both realms using the
same steps as upstream `apply-test-realms.sh`. Immediately beforehand, each user
password and the `maas-consumer-portal` client secret, redirect URI, and web
origin are substituted with entries from the test configuration, and the
realm's `accessTokenLifespan` is set to 600 seconds (see `../../README.md`,
"Access token lifetime"). Every other field is left untouched. Avoid hand-editing these snapshots; when upstream
moves on, recopy the JSON from a later commit and change the pinned commit
reference here.

Setup (switch) mode ignores this folder and pulls realm data from
`../tenant-a-realm.json`.
