import React from 'react';
import { Alert, FormGroup, MenuItem, Stack, StackItem, Truncate } from '@patternfly/react-core';
import { Link } from 'react-router-dom';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { getDisplayNameFromK8sResource, matchesNameOrDisplayName } from '@odh-dashboard/k8s-core';
import SearchSelector from '@odh-dashboard/ui-core/components/searchSelector/SearchSelector';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import { ProjectSectionID } from '#~/pages/projects/screens/detail/types';

type ProjectSelectorProps = {
  selectedProject: ProjectKind | null;
  setSelectedProject: (project: ProjectKind | null) => void;
  error?: Error;
};

const ProjectSelector: React.FC<ProjectSelectorProps> = ({
  selectedProject,
  setSelectedProject,
  error,
}) => {
  const { projects } = React.useContext(ProjectsContext);
  const [searchText, setSearchText] = React.useState('');
  const bySearchText = React.useCallback(
    (project: ProjectKind) =>
      matchesNameOrDisplayName(
        searchText,
        project.metadata.name,
        getDisplayNameFromK8sResource(project),
      ),
    [searchText],
  );

  const filteredProjects = projects;
  const visibleProjects = filteredProjects.filter(bySearchText);
  const projectLinkUrlParams = new URLSearchParams();
  projectLinkUrlParams.set('section', ProjectSectionID.MODEL_SERVER);

  return (
    <FormGroup label="Project" fieldId="deploy-model-project-selector" isRequired>
      <Stack hasGutter>
        <StackItem>
          <SearchSelector
            isFullWidth
            onSearchChange={(value) => setSearchText(value)}
            onSearchClear={() => setSearchText('')}
            searchValue={searchText}
            dataTestId="deploy-model-project-selector"
            toggleContent={
              selectedProject
                ? getDisplayNameFromK8sResource(selectedProject)
                : 'Select target project'
            }
            searchPlaceholder="Project name"
            appendTo={() => document.body}
          >
            {visibleProjects.length === 0 && <MenuItem isDisabled>No matching results</MenuItem>}
            {visibleProjects.map((project) => (
              <MenuItem
                key={project.metadata.name}
                isSelected={project.metadata.name === selectedProject?.metadata.name}
                onClick={() => {
                  setSearchText('');
                  setSelectedProject(project);
                }}
              >
                <Truncate content={getDisplayNameFromK8sResource(project)}>
                  {getDisplayNameFromK8sResource(project)}
                </Truncate>
              </MenuItem>
            ))}
          </SearchSelector>
        </StackItem>
        {error && selectedProject && (
          <StackItem>
            <Alert isInline variant="danger" title="Configuration required">
              {error.message}
              <div>
                <Link
                  to={`/projects/${
                    selectedProject.metadata.name
                  }?${projectLinkUrlParams.toString()}`}
                  data-testid="go-to-project-page-link"
                >
                  Go to <b>{getDisplayNameFromK8sResource(selectedProject)}</b> project page
                </Link>
              </div>
            </Alert>
          </StackItem>
        )}
      </Stack>
    </FormGroup>
  );
};

export default ProjectSelector;
