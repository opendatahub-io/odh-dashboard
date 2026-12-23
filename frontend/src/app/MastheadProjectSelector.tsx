import * as React from 'react';
import { getDescriptionFromK8sResource, isAiProject } from '@odh-dashboard/k8s-core';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import WorkingProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/WorkingProjectSelector';
import { WORKING_PROJECT_REVIEW_EVENT } from '#~/const';
import useNotification from '#~/utilities/useNotification';
import { AILabel } from '#~/pages/projects/screens/projects/AILabel';
import EmptyProjects from '#~/pages/projects/screens/projects/EmptyProjects';
import ManageProjectModal from '#~/pages/projects/screens/projects/ManageProjectModal';

const getProjectNameFromReviewEvent = (event: Event): string | undefined => {
  if (!(event instanceof CustomEvent)) {
    return undefined;
  }

  const { detail } = event;
  return typeof detail === 'object' &&
    detail !== null &&
    'projectName' in detail &&
    typeof detail.projectName === 'string'
    ? detail.projectName
    : undefined;
};

const createProjectResource: AccessReviewResourceAttributes = {
  group: 'project.openshift.io',
  resource: 'projectrequests',
  verb: 'create',
};

const MastheadProjectSelector: React.FC = () => {
  const { projects } = React.useContext(ProjectsContext);
  const { projects: workingProjects, activeProject } = useWorkingProject();
  const notification = useNotification();
  const [allowCreate, permissionsLoaded] = useAccessReview(createProjectResource);
  const [creation, setCreation] = React.useState<'empty' | 'create' | null>(null);
  const [pendingProjectName, setPendingProjectName] = React.useState<string | null>(null);
  const [pendingNotificationProjectName, setPendingNotificationProjectName] = React.useState<
    string | null
  >(null);
  const projectByName = React.useMemo(
    () => new Map(projects.map((project) => [project.metadata.name, project])),
    [projects],
  );

  React.useEffect(() => {
    if (pendingProjectName && pendingProjectName === activeProject?.name) {
      setPendingProjectName(null);
    }
  }, [pendingProjectName, activeProject?.name]);

  React.useEffect(() => {
    if (!pendingNotificationProjectName) {
      return;
    }
    const createdProject = workingProjects.find(
      ({ name }) => name === pendingNotificationProjectName,
    );
    if (createdProject) {
      setPendingNotificationProjectName(null);
      notification.success(
        'Project created',
        <>
          <strong>{createdProject.displayName || createdProject.name}</strong> was created
          successfully.
        </>,
      );
    }
  }, [pendingNotificationProjectName, workingProjects, notification]);

  React.useEffect(() => {
    const handleReviewRequest = (event: Event) => {
      const projectName = getProjectNameFromReviewEvent(event);
      if (!projectName) {
        return;
      }
      setPendingProjectName(projectName);
      setPendingNotificationProjectName(projectName);
    };
    window.addEventListener(WORKING_PROJECT_REVIEW_EVENT, handleReviewRequest);
    return () => window.removeEventListener(WORKING_PROJECT_REVIEW_EVENT, handleReviewRequest);
  }, []);

  return (
    <>
      <WorkingProjectSelector
        getProjectDescription={(name) => {
          const project = projectByName.get(name);
          return project ? getDescriptionFromK8sResource(project) : '';
        }}
        isAiProject={(name) => {
          const project = projectByName.get(name);
          return project ? isAiProject(project) : false;
        }}
        aiLabel={<AILabel />}
        getProjectHref={(name) => `/projects/${encodeURIComponent(name)}`}
        emptyListContent={(onClose) => (
          <EmptyProjects
            allowCreate={Boolean(permissionsLoaded && allowCreate)}
            onCancel={onClose}
            onCreateProject={() => {
              onClose();
              if (permissionsLoaded && allowCreate) {
                setCreation('empty');
              }
            }}
          />
        )}
        projectToReview={
          pendingProjectName !== activeProject?.name ? pendingProjectName ?? undefined : undefined
        }
        onProjectReviewClosed={() => setPendingProjectName(null)}
        onProjectSelected={(project) => {
          setPendingNotificationProjectName(null);
          setPendingProjectName(null);
          if (project.name === activeProject?.name) {
            return;
          }
          notification.info(`Now working in ${project.displayName || project.name}`);
        }}
        onCreateProject={permissionsLoaded && allowCreate ? () => setCreation('create') : undefined}
      />
      {creation && (
        <ManageProjectModal
          title={creation === 'empty' ? 'No projects' : undefined}
          description={
            creation === 'empty'
              ? 'There are no projects available to you in this cluster. Do you want to create one?'
              : undefined
          }
          onClose={(name) => {
            if (name) {
              setPendingProjectName(name);
              setPendingNotificationProjectName(name);
            }
            setCreation(null);
          }}
        />
      )}
    </>
  );
};

export default MastheadProjectSelector;
