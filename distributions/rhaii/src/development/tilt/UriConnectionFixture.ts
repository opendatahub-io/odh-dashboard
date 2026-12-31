import type { ConnectionTypeConfigMapObj } from '@odh-dashboard/k8s-core';

export const createTiltUriConnectionType = (namespace: string): ConnectionTypeConfigMapObj => ({
  apiVersion: 'v1',
  kind: 'ConfigMap',
  metadata: {
    name: 'uri-v1',
    namespace,
    labels: {
      'opendatahub.io/dashboard': 'true',
      'opendatahub.io/connection-type': 'true',
    },
    annotations: {
      'openshift.io/display-name': 'URI',
      'openshift.io/description': 'Direct model URI for the RHAII Tilt environment.',
      'opendatahub.io/disabled': 'false',
    },
  },
  data: {
    fields: [
      {
        envVar: 'URI',
        name: 'URI',
        description: 'URI of the model to deploy.',
        required: true,
        type: 'uri',
        properties: {},
      },
    ],
  },
});
