import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { DashboardEmptyTableView, Table } from '@odh-dashboard/ui-core';
import { getDisplayNameFromK8sResource, matchesNameOrDisplayName } from '@odh-dashboard/k8s-core';
import { useBrowserStorage } from '@odh-dashboard/ui-core/utilities';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { getProjectOwner, isAiProject } from '#~/concepts/projects/utils';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import ProjectTableRow from '#~/pages/projects/screens/projects/ProjectTableRow';
import ProjectsToolbar from '#~/pages/projects/screens/projects/ProjectsToolbar';
import {
  aiProjectFilterKey,
  initialProjectsFilterData,
  ProjectsFilterDataType,
} from '#~/pages/projects/screens/projects/const';
import useFilters from '#~/utilities/useFilters';
import { columns } from './tableData';
import DeleteProjectModal from './DeleteProjectModal';
import ManageProjectModal from './ManageProjectModal';
import ProjectChangeConfirmation from './ProjectChangeConfirmation';

const PROJECT_FILTER_STORAGE_KEY = 'odh.dashboard.projects.type.filter';

type ProjectListViewProps = {
  allowCreate: boolean;
};

const getAiProjects = (projects: ProjectKind[]) => {
  return projects.filter((project) => {
    return isAiProject(project);
  });
};

const ProjectListView: React.FC<ProjectListViewProps> = ({ allowCreate }) => {
  const { projects } = React.useContext(ProjectsContext);
  const navigate = useNavigate();
  const { activeProject } = useWorkingProject();
  const [projectFilter, setProjectFilter] = useBrowserStorage<string>(
    PROJECT_FILTER_STORAGE_KEY,
    aiProjectFilterKey,
    true,
    true,
  );

  const { filterData, onFilterUpdate, onClearFilters } =
    useFilters<ProjectsFilterDataType>(initialProjectsFilterData);

  const aiProjectNum = getAiProjects(projects).length;
  const fullProjectNum = projects.length;

  const filteredProjects = React.useMemo(
    () =>
      projects.filter((project) => {
        const nameFilter = filterData.Name;
        const userFilter = filterData.User?.toLowerCase();
        const aiProjectFilter = projectFilter === aiProjectFilterKey;

        if (aiProjectFilter && !isAiProject(project)) {
          return false;
        }
        if (
          nameFilter &&
          !matchesNameOrDisplayName(
            nameFilter,
            project.metadata.name,
            getDisplayNameFromK8sResource(project),
          )
        ) {
          return false;
        }

        return !userFilter || getProjectOwner(project).toLowerCase().includes(userFilter);
      }),
    [projects, filterData, projectFilter],
  );

  const [deleteData, setDeleteData] = React.useState<ProjectKind | undefined>();
  const [editData, setEditData] = React.useState<ProjectKind | undefined>();
  const [refreshIds, setRefreshIds] = React.useState<string[]>([]);
  const [pendingProjectNavigation, setPendingProjectNavigation] = React.useState<ProjectKind>();

  const handleProjectClick = (project: ProjectKind) => {
    const projectName = project.metadata.name;
    if (!projectName || !activeProject || projectName === activeProject.name) {
      if (projectName) {
        navigate(`/projects/${projectName}`);
      }
      return;
    }

    setPendingProjectNavigation(project);
  };

  return (
    <>
      <ProjectChangeConfirmation
        project={
          pendingProjectNavigation
            ? {
                name: pendingProjectNavigation.metadata.name || '',
                displayName: getDisplayNameFromK8sResource(pendingProjectNavigation),
              }
            : undefined
        }
        onConfirm={(project) => {
          navigate(`/projects/${project.name}`);
          setPendingProjectNavigation(undefined);
        }}
        onCancel={() => {
          setPendingProjectNavigation(undefined);
        }}
      />
      <Table
        enablePagination
        loading={false}
        defaultSortColumn={0}
        data={filteredProjects}
        columns={columns}
        emptyTableView={<DashboardEmptyTableView onClearFilters={onClearFilters} />}
        data-testid="project-view-table"
        rowRenderer={(project) => (
          <ProjectTableRow
            key={project.metadata.uid}
            obj={project}
            isRefreshing={refreshIds.includes(project.metadata.uid || '')}
            setEditData={(data) => setEditData(data)}
            setDeleteData={(data) => setDeleteData(data)}
            currentProjectFilterType={projectFilter}
            onProjectClick={handleProjectClick}
          />
        )}
        onClearFilters={onClearFilters}
        toolbarContent={
          <ProjectsToolbar
            setProjectFilter={setProjectFilter}
            projectFilter={projectFilter}
            allowCreate={allowCreate}
            filterData={filterData}
            onFilterUpdate={onFilterUpdate}
            aiProjectNum={aiProjectNum}
            fullProjectNum={fullProjectNum}
          />
        }
      />
      {!!editData && (
        <ManageProjectModal
          onClose={(newProjectName) => {
            if (newProjectName) {
              navigate(`/projects/${newProjectName}`);
              return;
            }

            const refreshId = editData.metadata.uid;
            if (refreshId) {
              setRefreshIds((otherIds) => [...otherIds, refreshId]);
            }

            setEditData(undefined);

            setRefreshIds((ids) => ids.filter((id) => id !== refreshId));
          }}
          editProjectData={editData}
        />
      )}
      {deleteData ? (
        <DeleteProjectModal
          deleteData={deleteData}
          onClose={() => {
            setDeleteData(undefined);
          }}
        />
      ) : null}
    </>
  );
};

export default ProjectListView;
