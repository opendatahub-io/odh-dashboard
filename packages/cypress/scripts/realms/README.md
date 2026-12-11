# MaaS OIDC test realms

This is the subset of the MaaS backend test realm needed by the Portal E2E:

- [tenant-a-realm.json](https://github.com/opendatahub-io/models-as-a-service/blob/main/docs/samples/install/keycloak/test-realms/tenant-a-realm.json)

The bundled realm keeps the two Portal users and the `test-client` token mappers.
The setup script generates fresh passwords, adds the test subscription groups,
creates a confidential Portal client, and limits its redirect origins to the
test Portal. Keep the token mappers aligned with the upstream realm.
