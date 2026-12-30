// Remote entry for a notebooks image that still contributes its own area definition.
const legacyNotebooksArea = 'plugin-notebooks';
const notebooksFlags = { required: [legacyNotebooksArea] };
window.notebooks = {
  init() {},
  async get() {
    return () => ({
      default: [
        {
          type: 'app.area',
          properties: { id: legacyNotebooksArea, featureFlags: ['workbenchesV2'] },
        },
        {
          type: 'app.navigation/href',
          flags: notebooksFlags,
          properties: {
            id: 'notebooks-kf-workspacekinds',
            title: 'Workspace Kinds',
            href: '/notebooks/workspacekinds',
            section: 'settings-environment-setup',
            accessReview: { group: 'kubeflow.org', resource: 'workspacekinds', verb: 'create' },
          },
        },
        {
          type: 'app.project-details/tab',
          flags: notebooksFlags,
          properties: {
            id: 'workbenches-v2',
            title: 'Workspaces',
            component: async () => () => null,
          },
        },
      ],
    });
  },
};
