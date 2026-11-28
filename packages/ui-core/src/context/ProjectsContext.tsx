import * as React from 'react';
import type { ProjectKind } from '@odh-dashboard/k8s-core';

export type ProjectsContextType = {
  projects: ProjectKind[];
  modelServingProjects: ProjectKind[];
  /** eg. Terminating state, etc */
  nonActiveProjects: ProjectKind[];

  /** Some component set this value, you should use this instead of projects[0] */
  preferredProject: ProjectKind | null;
  /**
   * Allows for navigation to be unimpeded by project selection
   * @see useSyncPreferredProject
   */
  updatePreferredProject: (project: ProjectKind | null) => void;
  waitForProject: (projectName: string) => Promise<void>;

  loaded: boolean;
  loadError: Error | undefined;
  /**
   * The project source denied the listing (e.g. namespace list forbidden) rather than
   * returning an empty result. Hosts without a listing-permission distinction omit it.
   * When true, `projects` is empty because it could not be loaded, not because none
   * exist.
   */
  listingUnavailable?: boolean;
};

export const ProjectsContext = React.createContext<ProjectsContextType>({
  projects: [],
  modelServingProjects: [],
  nonActiveProjects: [],
  preferredProject: null,
  updatePreferredProject: () => undefined,
  loaded: false,
  loadError: new Error('Not in project provider'),
  listingUnavailable: false,
  waitForProject: () => Promise.resolve(),
});
