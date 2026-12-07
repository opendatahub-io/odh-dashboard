/* eslint-disable @cspell/spellchecker */
import type {
  NavExtension,
  ProjectDetailsTab,
  RouteExtension,
} from '@odh-dashboard/plugin-core/extension-points';

// This must match the host-owned SupportedArea.PLUGIN_NOTEBOOKS
const PLUGIN_NOTEBOOKS = 'plugin-notebooks';

const extensions: (NavExtension | RouteExtension | ProjectDetailsTab)[] = [
  {
    type: 'app.navigation/href',
    flags: {
      required: [PLUGIN_NOTEBOOKS],
    },
    properties: {
      id: 'notebooks-kf-workspacekinds',
      title: 'Workspace Kinds',
      href: '/notebooks/workspacekinds',
      section: 'settings-environment-setup',
      path: '/notebooks/workspacekinds/*',
      label: 'Dev Preview',
      accessReview: {
        group: 'kubeflow.org',
        resource: 'workspacekinds',
        verb: 'create',
      },
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [PLUGIN_NOTEBOOKS],
    },
    properties: {
      path: '/notebooks/*',
      component: () => import('./NotebooksWrapper'),
    },
  },
  {
    type: 'app.project-details/tab',
    properties: {
      id: 'workbenches-v2',
      title: 'Workspaces',
      component: () => import('./WorkspacesProjectDetailsTab'),
    },
    flags: {
      required: [PLUGIN_NOTEBOOKS],
    },
  },
];

export default extensions;
