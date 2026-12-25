import * as React from 'react';
import {
  Alert,
  AlertActionCloseButton,
  AlertGroup,
  Badge,
  Button,
  Bullseye,
  Content,
  DataList,
  DataListCell,
  DataListItem,
  DataListItemCells,
  DataListItemRow,
  EmptyState,
  EmptyStateBody,
  Flex,
  FlexItem,
  FormGroup,
  TextInput,
  // ContentModal does not support the split create/select footer required here.
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  Modal,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  ModalBody,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  ModalHeader,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  ModalFooter,
  Popover,
  SearchInput,
  Stack,
  StackItem,
  Title,
  Truncate,
} from '@patternfly/react-core';
import {
  CheckIcon,
  OutlinedFolderIcon,
  SearchIcon,
  OutlinedQuestionCircleIcon,
} from '@patternfly/react-icons';
import { Link } from 'react-router-dom';
import { isValidK8sName } from '@odh-dashboard/k8s-core';
import ProjectSelectorEmptyState from './ProjectSelectorEmptyState';
import WorkingProjectSelectorFooter from './WorkingProjectSelectorFooter';
import ContentModal from '../ContentModal';
import {
  type ProjectIdentity,
  type WorkingProjectStatus,
  useWorkingProject,
  WorkingProjectStatusLabelValue,
  WorkingProjectStatusValue,
} from '../../context/WorkingProjectContext';
import SimpleSelect from '../SimpleSelect';
import FieldGroupHelpLabelIcon from '../FieldGroupHelpLabelIcon';
import DashboardModalFooter from '../DashboardModalFooter';
import TruncatedText from '../TruncatedText';
import './WorkingProjectSelector.scss';

type Props = {
  /** Opt into the xKS manual namespace UX when project listing is unavailable. */
  manualProjectMode?: boolean;
  getProjectDescription?: (name: string) => string;
  isAiProject?: (name: string) => boolean;
  /**
   * Projects kept by the "AI projects only" filter; defaults to isAiProject.
   * Lets a host keep projects whose classification is unknown reachable
   * without showing the AI badge on them.
   */
  isInAiFilter?: (name: string) => boolean;
  aiLabel?: React.ReactNode;
  getProjectHref?: (name: string) => string;
  onCreateProject?: () => void;
  /** Called after a project selection completes successfully. */
  onProjectSelected?: (project: ProjectIdentity) => void;
  onProjectReviewClosed?: () => void;
  projectToReview?: string;
  emptyListContent: React.ReactNode | ((onClose: () => void) => React.ReactNode);
};

const selectorHelp = {
  working:
    'The project you are currently working in. Actions such as deployments and configurations will apply to this project.',
  available:
    'Projects you have access to in this cluster. Use the filter to narrow the list or add an existing project.',
} as const;

const SelectorHelp: React.FC<{ title: string; content: string; testId: string }> = ({
  title,
  content,
  testId,
}) => (
  <Popover showClose headerContent={title} bodyContent={content}>
    <Button
      variant="plain"
      className="odh-working-project-selector__help pf-v6-u-p-0"
      data-testid={testId}
      aria-label={`${title} information`}
    >
      <OutlinedQuestionCircleIcon />
    </Button>
  </Popover>
);

const getWorkingProjectLabel = (status: WorkingProjectStatus): string =>
  WorkingProjectStatusLabelValue[status];

const AddProjectModal: React.FC<{
  manualProjectMode?: boolean;
  onClose: () => void;
  onAdded: (project: ProjectIdentity, isFirstProject: boolean) => void;
}> = ({ manualProjectMode = false, onClose, onAdded }) => {
  const headingId = React.useId();
  const errorId = React.useId();
  const [name, setName] = React.useState('');
  const [result, setResult] = React.useState<ProjectIdentity | null>(null);
  const [error, setError] = React.useState('');
  const [searching, setSearching] = React.useState(false);
  const request = React.useRef<AbortController | null>(null);
  const { projects, discoverProject, rememberProject } = useWorkingProject();
  const [isAddingProject, setIsAddingProject] = React.useState(false);
  const valid = name.length <= 63 && isValidK8sName(name);
  const cancel = () => {
    request.current?.abort();
    onClose();
  };
  React.useEffect(() => () => request.current?.abort(), []);

  const search = () => {
    if (!valid || searching || isAddingProject || !discoverProject) {
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearching(true);
    setError('');
    setResult(null);
    void discoverProject(name, controller.signal)
      .then((project) => {
        if (!controller.signal.aborted && project.name === name) {
          setResult(project);
        } else if (!controller.signal.aborted) {
          setError('No access to that project, or it does not exist.');
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'Unable to search for projects.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      });
  };

  return (
    <Modal variant="medium" isOpen onClose={cancel} aria-labelledby={headingId}>
      <ModalHeader title="Add project" labelId={headingId} />
      <ModalBody>
        <Stack hasGutter>
          <Content component={manualProjectMode ? 'small' : undefined}>
            {manualProjectMode
              ? 'Search for an existing project by its resource name to add it to the project selector. Added projects remain visible in this browser until its data is cleared. This does not create a project or grant access.'
              : 'Find an existing project by its resource name and add it to your available projects. This does not create a project.'}
          </Content>
          <FormGroup
            label="Resource name"
            fieldId="manual-project-name"
            labelHelp={
              manualProjectMode ? (
                <FieldGroupHelpLabelIcon
                  title="Resource name"
                  content="Enter the exact Kubernetes namespace resource name, not its display name. You must have access to the project to add it."
                  buttonTestId="manual-project-name-help"
                  popoverBodyTestId="manual-project-name-help-content"
                />
              ) : undefined
            }
          >
            <Flex spaceItems={manualProjectMode ? { default: 'spaceItemsXs' } : undefined}>
              <FlexItem flex={{ default: 'flex_1' }}>
                <TextInput
                  id="manual-project-name"
                  data-testid="manual-project-name"
                  value={name}
                  isDisabled={isAddingProject}
                  placeholder="Enter resource name"
                  validated={manualProjectMode && error ? 'error' : undefined}
                  aria-invalid={manualProjectMode && error ? true : undefined}
                  aria-describedby={manualProjectMode && error ? errorId : undefined}
                  onChange={(_event, value) => {
                    if (isAddingProject) {
                      return;
                    }
                    request.current?.abort();
                    setName(value);
                    setResult(null);
                    setError('');
                    setSearching(false);
                  }}
                />
              </FlexItem>
              <FlexItem>
                <Button
                  className={manualProjectMode ? 'pf-v6-u-px-lg' : undefined}
                  variant="secondary"
                  isDisabled={!valid || searching || isAddingProject}
                  isLoading={searching}
                  onClick={search}
                >
                  Search
                </Button>
              </FlexItem>
            </Flex>
            {manualProjectMode && result && (
              <Alert
                data-testid="manual-project-lookup-success"
                className="pf-v6-u-mt-sm"
                isInline
                isPlain
                isLiveRegion
                variant="success"
                title={`Found project "${name}". Select Add project to make it available.`}
              />
            )}
            {manualProjectMode && error && (
              <Alert
                id={errorId}
                data-testid="manual-project-lookup-error"
                className="pf-v6-u-mt-sm"
                isInline
                isPlain
                isLiveRegion
                variant="danger"
                title={error}
              />
            )}
          </FormGroup>
          {name && !valid && (
            <Alert
              isInline
              variant="danger"
              title="Enter a valid resource name (lowercase letters, numbers, and hyphens; maximum 63 characters)."
            />
          )}
          {!manualProjectMode && result && (
            <Alert
              isInline
              variant="success"
              title={`Found project "${name}". Select Add project to make it available.`}
            />
          )}
          {!manualProjectMode && error && <Alert isInline variant="danger" title={error} />}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <DashboardModalFooter
          submitLabel="Add project"
          onSubmit={() => {
            if (!result || result.name !== name || isAddingProject || !rememberProject) {
              return;
            }
            if (projects.some((project) => project.name === name)) {
              cancel();
              return;
            }
            const controller = new AbortController();
            request.current = controller;
            setIsAddingProject(true);
            void rememberProject(name, controller.signal)
              .then(() => {
                if (!controller.signal.aborted) {
                  onAdded(result, projects.length === 0);
                }
              })
              .catch((reason: unknown) => {
                if (!controller.signal.aborted) {
                  setResult(null);
                  setError(reason instanceof Error ? reason.message : 'Unable to add project.');
                }
              })
              .finally(() => {
                if (!controller.signal.aborted) {
                  setIsAddingProject(false);
                }
              });
          }}
          isSubmitDisabled={!result || searching || isAddingProject}
          isSubmitLoading={isAddingProject}
          onCancel={cancel}
        />
      </ModalFooter>
    </Modal>
  );
};

const WorkingProjectSelector: React.FC<Props> = (props) => {
  const {
    status,
    projects,
    activeProject,
    discoverProject,
    rememberProject,
    pendingProjectChange,
    confirmProjectChange,
    cancelProjectChange,
    isConfirmingProjectChange,
    projectChangeError,
  } = useWorkingProject();
  const isEmptyProjectList = status === WorkingProjectStatusValue.EmptyList;
  const isListingUnavailable = status === WorkingProjectStatusValue.ListingUnavailable;
  const manualFallback = props.manualProjectMode && isListingUnavailable;
  const notificationSequence = React.useRef(0);
  const [addedProject, setAddedProject] = React.useState<
    (ProjectIdentity & { notificationId: number }) | null
  >(null);
  const [updatedProject, setUpdatedProject] = React.useState<
    (ProjectIdentity & { notificationId: number }) | null
  >(null);
  const [open, setOpen] = React.useState(false);
  const openSource = React.useRef<'manual' | 'review' | null>(null);
  React.useEffect(() => {
    if (props.projectToReview) {
      if (openSource.current !== 'manual') {
        openSource.current = 'review';
        setOpen(true);
      }
    } else if (openSource.current === 'review') {
      openSource.current = null;
      setOpen(false);
    }
  }, [props.projectToReview]);
  const [adding, setAdding] = React.useState(false);
  const [addedProjectToReview, setAddedProjectToReview] = React.useState<string>();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    openSource.current = null;
    setAdding(false);
    setAddedProjectToReview(undefined);
    if (props.projectToReview) {
      props.onProjectReviewClosed?.();
    }
    triggerRef.current?.focus();
  };
  const cancelProjectChangeRequest = () => {
    if (isConfirmingProjectChange) {
      return;
    }
    cancelProjectChange?.();
    pendingProjectChange?.onCancel?.();
    if (pendingProjectChange?.reopenSelectorOnCancel ?? true) {
      setOpen(true);
    } else {
      setOpen(false);
    }
  };
  const handleProjectSelected = (project: ProjectIdentity) => {
    if (manualFallback && project.name !== activeProject?.name) {
      setUpdatedProject({ ...project, notificationId: ++notificationSequence.current });
    }
    props.onProjectSelected?.(project);
  };
  const confirmProjectChangeRequest = async () => {
    const project = await confirmProjectChange?.();
    if (project) {
      handleProjectSelected(project);
    }
  };
  const label = activeProject
    ? `Project: ${activeProject.displayName || activeProject.name}`
    : status === 'loading'
    ? 'Loading projects'
    : status === 'empty-list'
    ? 'No projects'
    : status === 'listing-unavailable'
    ? manualFallback && projects.length === 0
      ? 'No projects'
      : 'No project selected'
    : getWorkingProjectLabel(status);

  return (
    <>
      <Button
        ref={triggerRef}
        variant="control"
        className="odh-working-project-selector"
        data-testid="working-project-selector"
        aria-haspopup="dialog"
        isDisabled={status === WorkingProjectStatusValue.Loading}
        isLoading={status === WorkingProjectStatusValue.Loading}
        icon={isEmptyProjectList ? undefined : <OutlinedFolderIcon />}
        onClick={() => {
          openSource.current = 'manual';
          setOpen(true);
        }}
      >
        <Flex
          alignItems={{ default: 'alignItemsCenter' }}
          flexWrap={{ default: 'nowrap' }}
          spaceItems={{ default: 'spaceItemsSm' }}
        >
          <FlexItem className="odh-working-project-selector__name">
            <Truncate content={label} tooltipPosition="bottom" />
          </FlexItem>
          {activeProject && props.isAiProject?.(activeProject.name) && (
            <FlexItem>{props.aiLabel}</FlexItem>
          )}
        </Flex>
      </Button>
      {open &&
        (adding && discoverProject && rememberProject ? (
          <AddProjectModal
            manualProjectMode={manualFallback}
            onClose={manualFallback ? close : () => setAdding(false)}
            onAdded={(project, isFirstProject) => {
              if (manualFallback) {
                setAddedProject({ ...project, notificationId: ++notificationSequence.current });
              }
              if (manualFallback && isFirstProject) {
                setUpdatedProject({ ...project, notificationId: ++notificationSequence.current });
                props.onProjectSelected?.(project);
                close();
              } else {
                if (manualFallback) {
                  setAddedProjectToReview(project.name);
                }
                setAdding(false);
              }
            }}
          />
        ) : (
          <WorkingProjectModal
            {...props}
            projectToReview={addedProjectToReview ?? props.projectToReview}
            onProjectSelected={handleProjectSelected}
            onClose={close}
            onAddProject={discoverProject && rememberProject ? () => setAdding(true) : undefined}
          />
        ))}
      {(addedProject || updatedProject) && (
        <AlertGroup isToast aria-live="polite">
          {updatedProject && (
            <Alert
              key={`updated-${updatedProject.notificationId}`}
              data-testid="working-project-updated-notification"
              variant="info"
              title="Working project updated"
              timeout={8000}
              onTimeout={() => setUpdatedProject(null)}
              actionClose={<AlertActionCloseButton onClose={() => setUpdatedProject(null)} />}
            >
              You&apos;re now working in{' '}
              <strong>{updatedProject.displayName || updatedProject.name}</strong>.
            </Alert>
          )}
          {addedProject && (
            <Alert
              key={`added-${addedProject.notificationId}`}
              data-testid="project-added-notification"
              variant="success"
              title="Project added"
              timeout={8000}
              onTimeout={() => setAddedProject(null)}
              actionClose={<AlertActionCloseButton onClose={() => setAddedProject(null)} />}
            >
              “{addedProject.displayName || addedProject.name}” is now available in the project
              selector.
            </Alert>
          )}
        </AlertGroup>
      )}
      {pendingProjectChange && (
        <ContentModal
          title={pendingProjectChange.title ?? 'Switch projects?'}
          onClose={cancelProjectChangeRequest}
          variant="small"
          dataTestId="switch-project-modal"
          titleIconVariant={pendingProjectChange.showTitleIcon === false ? undefined : 'warning'}
          contents={pendingProjectChange.description}
          error={projectChangeError}
          alertTitle="Unable to switch projects"
          buttonActions={[
            {
              label: pendingProjectChange.confirmLabel ?? 'Continue',
              onClick: () => void confirmProjectChangeRequest(),
              variant: 'primary',
              dataTestId: 'confirm-project-switch',
              isDisabled: isConfirmingProjectChange,
              isLoading: isConfirmingProjectChange,
            },
            {
              label: 'Cancel',
              onClick: cancelProjectChangeRequest,
              variant: 'link',
              dataTestId: 'cancel-project-switch',
              isDisabled: isConfirmingProjectChange,
            },
          ]}
        />
      )}
    </>
  );
};

const WorkingProjectModal: React.FC<
  Omit<Props, 'onProjectReviewClosed'> & { onClose: () => void; onAddProject?: () => void }
> = ({
  manualProjectMode = false,
  getProjectDescription,
  isAiProject,
  isInAiFilter = isAiProject,
  aiLabel,
  getProjectHref,
  onCreateProject,
  onProjectSelected,
  projectToReview,
  emptyListContent,
  onClose,
  onAddProject,
}) => {
  const headingId = React.useId();
  const {
    status,
    projects,
    activeProject,
    selectProject,
    requestProjectChange,
    hasProjectChangeHandler,
  } = useWorkingProject();
  const isEmptyProjectList = status === WorkingProjectStatusValue.EmptyList;
  const isListingUnavailable = status === WorkingProjectStatusValue.ListingUnavailable;
  const manualFallback = manualProjectMode && isListingUnavailable;
  const showManualEmptyContent = isListingUnavailable && projects.length === 0;
  const shouldShowEmptyProjectState =
    isEmptyProjectList ||
    (status === WorkingProjectStatusValue.RouteInvalid && projects.length === 0);
  const [selecting, setSelecting] = React.useState(false);
  const [hasUserSelectedProject, setHasUserSelectedProject] = React.useState(false);
  const [selectionError, setSelectionError] = React.useState<Error>();
  const close = () => {
    if (!selecting) {
      onClose();
    }
  };
  const [selectedName, setSelectedName] = React.useState(
    projectToReview ?? activeProject?.name ?? '',
  );
  const [isReviewSelection, setIsReviewSelection] = React.useState(Boolean(projectToReview));
  React.useEffect(() => {
    if (projectToReview) {
      setSelectedName(projectToReview);
      setHasUserSelectedProject(true);
      setIsReviewSelection(true);
    }
  }, [projectToReview]);
  const [search, setSearch] = React.useState('');
  const [selectedFilter, setFilter] = React.useState<string>();
  const scrolledRowRef = React.useRef<HTMLElement | null>(null);
  const scrollFrameRef = React.useRef<number>();
  const reviewProjectMatchesAiFilter = !projectToReview || Boolean(isInAiFilter?.(projectToReview));
  const activeProjectMatchesAiFilter =
    !activeProject || Boolean(isInAiFilter?.(activeProject.name));
  const filter =
    selectedFilter ??
    (isInAiFilter && reviewProjectMatchesAiFilter && activeProjectMatchesAiFilter ? 'ai' : 'all');
  const changeSelectedProject = (_event: React.SyntheticEvent, name: string) => {
    if (selecting) {
      return;
    }
    setSelectedName(name);
    setHasUserSelectedProject(true);
    setSelectionError(undefined);
    if (name !== projectToReview) {
      setIsReviewSelection(false);
    }
  };
  const aiProjectCount = isInAiFilter
    ? projects.filter(({ name }) => isInAiFilter(name)).length
    : 0;
  const projectCount = filter === 'ai' ? aiProjectCount : projects.length;
  const filterLabel = filter === 'ai' ? 'AI projects only' : 'All projects';
  const filterToggleLabel = (
    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
      <FlexItem>{filterLabel}</FlexItem>
      <FlexItem>
        <Badge
          isRead
          className="odh-working-project-selector__count"
          screenReaderText={`${filterLabel}: ${projectCount} projects`}
        >
          {projectCount}
        </Badge>
      </FlexItem>
      {filter === 'ai' && aiLabel && <FlexItem>{aiLabel}</FlexItem>}
    </Flex>
  );
  const filterOptionLabel = (label: string, count: number, showAiLabel = false) => (
    <Flex
      alignItems={{ default: 'alignItemsCenter' }}
      flexWrap={{ default: 'nowrap' }}
      spaceItems={{ default: 'spaceItemsSm' }}
      className="odh-working-project-selector__filter-option"
    >
      <FlexItem>{label}</FlexItem>
      <FlexItem>
        <Badge
          isRead
          className="odh-working-project-selector__count"
          screenReaderText={`${label}: ${count} projects`}
        >
          {count}
        </Badge>
      </FlexItem>
      {showAiLabel && aiLabel && <FlexItem>{aiLabel}</FlexItem>}
    </Flex>
  );
  const selectedProject = projects.find(({ name }) => name === selectedName);
  const visibleProjects = projects.filter(({ name, displayName }) => {
    const query = search.trim().toLowerCase();
    return (
      (filter !== 'ai' || isInAiFilter?.(name)) &&
      (!query ||
        [name, displayName, getProjectDescription?.(name)].some((value) =>
          value?.toLowerCase().includes(query),
        ))
    );
  });
  const reviewedProjectVisible = visibleProjects.some(({ name }) => name === projectToReview);
  React.useEffect(() => {
    if (!projectToReview) {
      scrolledRowRef.current = null;
      if (scrollFrameRef.current !== undefined) {
        cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = undefined;
      }
      return;
    }

    scrollFrameRef.current = requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(
        `[data-testid="working-project-option-${projectToReview}"]`,
      );
      if (row && row !== scrolledRowRef.current) {
        row.scrollIntoView({ block: 'nearest' });
        scrolledRowRef.current = row;
      }
      scrollFrameRef.current = undefined;
    });

    return () => {
      if (scrollFrameRef.current !== undefined) {
        cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = undefined;
      }
    };
  }, [projectToReview, reviewedProjectVisible]);
  const canSelectProject =
    status === WorkingProjectStatusValue.Listed ||
    status === WorkingProjectStatusValue.ListingUnavailable ||
    status === WorkingProjectStatusValue.NoProjectSelected ||
    status === WorkingProjectStatusValue.RouteInvalid;
  const activeLabel = activeProject?.displayName || activeProject?.name;
  const projectHref = activeProject ? getProjectHref?.(activeProject.name) : undefined;
  const emptyProjectContent =
    typeof emptyListContent === 'function' ? emptyListContent(onClose) : emptyListContent;

  const isActiveProjectSelected = selectedName === activeProject?.name && !isReviewSelection;

  const submitSelection = async () => {
    if (
      !selectedProject ||
      (manualFallback && selectedName === activeProject?.name) ||
      isActiveProjectSelected ||
      selecting
    ) {
      return;
    }
    setSelecting(true);
    setSelectionError(undefined);
    try {
      if (
        hasProjectChangeHandler &&
        requestProjectChange &&
        selectedProject.name !== activeProject?.name
      ) {
        await requestProjectChange(selectedProject);
        onClose();
      } else {
        await selectProject(selectedProject);
        onProjectSelected?.(selectedProject);
        onClose();
      }
    } catch (error) {
      setSelectionError(
        error instanceof Error ? error : new Error('Unable to change project. Try again.'),
      );
    } finally {
      setSelecting(false);
    }
  };

  return (
    <Modal
      variant={shouldShowEmptyProjectState || manualFallback ? 'medium' : 'large'}
      isOpen
      onClose={close}
      aria-labelledby={headingId}
    >
      <ModalHeader title="Project selector" labelId={headingId} />
      <ModalBody>
        <Stack hasGutter>
          {status === WorkingProjectStatusValue.Loading ? (
            <Content>Loading projects…</Content>
          ) : status === WorkingProjectStatusValue.ProjectSourceError ||
            status === WorkingProjectStatusValue.ProviderAbsent ? (
            <Alert isInline variant="danger" title="Projects unavailable">
              Unable to load projects. Try again later.
            </Alert>
          ) : shouldShowEmptyProjectState || showManualEmptyContent ? (
            <ProjectSelectorEmptyState
              content={emptyProjectContent}
              showManualEmptyContent={showManualEmptyContent}
              manualProjectMode={manualProjectMode}
              onAddProject={onAddProject}
              onClose={onClose}
            />
          ) : (
            <>
              {activeProject && (
                <StackItem>
                  {!manualFallback && (
                    <Flex
                      className="pf-v6-u-mb-sm"
                      alignItems={{ default: 'alignItemsCenter' }}
                      spaceItems={{ default: 'spaceItemsSm' }}
                    >
                      <Title headingLevel="h2" size="md">
                        Working project
                      </Title>
                      <SelectorHelp
                        title="Working project"
                        content={selectorHelp.working}
                        testId="working-project-help"
                      />
                    </Flex>
                  )}
                  {manualFallback && (
                    <Flex
                      alignItems={{ default: 'alignItemsCenter' }}
                      spaceItems={{ default: 'spaceItemsSm' }}
                    >
                      <Title headingLevel="h2" size="md">
                        Working project
                      </Title>
                      <FieldGroupHelpLabelIcon
                        title="Working project"
                        content="The project used by project-scoped pages. Select another available project to change your working project."
                        buttonTestId="working-project-help"
                      />
                    </Flex>
                  )}
                  <Flex>
                    <FlexItem>
                      {manualFallback ? activeLabel : <strong>{activeLabel}</strong>}
                    </FlexItem>
                    {projectHref && (
                      <FlexItem>
                        <Link to={projectHref} onClick={onClose}>
                          Go to <OutlinedFolderIcon /> <strong>{activeLabel}</strong>
                        </Link>
                      </FlexItem>
                    )}
                  </Flex>
                </StackItem>
              )}
              {status === 'listing-unavailable' && !manualFallback && (
                <Alert isInline variant="info" title="Project listing unavailable">
                  Only individually validated projects are shown.
                </Alert>
              )}
              <StackItem className="odh-working-project-selector__available-header pf-v6-u-mt-md">
                <Stack hasGutter={false}>
                  <StackItem className="pf-v6-u-mb-sm">
                    <Flex
                      alignItems={{ default: 'alignItemsCenter' }}
                      spaceItems={{ default: 'spaceItemsSm' }}
                    >
                      <Title headingLevel="h2" size="md">
                        Available projects
                      </Title>
                      {!manualFallback && (
                        <SelectorHelp
                          title="Available projects"
                          content={selectorHelp.available}
                          testId="available-projects-help"
                        />
                      )}
                      {manualFallback && (
                        <FieldGroupHelpLabelIcon
                          title="Available projects"
                          content="Only projects you have added and that the provider has validated are shown. Use Add project to search for another project by its resource name."
                          buttonTestId="available-projects-help"
                        />
                      )}
                    </Flex>
                  </StackItem>
                  <StackItem>
                    <Flex
                      alignItems={{ default: 'alignItemsCenter' }}
                      flexWrap={{ default: 'wrap' }}
                    >
                      {/* The effective filter predicate: a host may supply
                          isInAiFilter without isAiProject. */}
                      {(isInAiFilter || manualFallback) && (
                        <FlexItem>
                          <SimpleSelect
                            ariaLabel="Project type"
                            dataTestId="working-project-filter"
                            value={filter}
                            toggleLabel={filterToggleLabel}
                            toggleProps={{
                              className: 'odh-working-project-selector__filter-toggle',
                            }}
                            onChange={setFilter}
                            options={[
                              {
                                key: 'all',
                                label: 'All projects',
                                dropdownLabel: filterOptionLabel('All projects', projects.length),
                                dataTestId: 'working-project-filter-all',
                              },
                              ...(isInAiFilter
                                ? [
                                    {
                                      key: 'ai',
                                      label: 'AI projects only',
                                      dropdownLabel: filterOptionLabel(
                                        'AI projects only',
                                        aiProjectCount,
                                        true,
                                      ),
                                      dataTestId: 'working-project-filter-ai',
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        </FlexItem>
                      )}
                      <FlexItem flex={{ default: 'flex_1' }}>
                        <SearchInput
                          aria-label="Filter projects by name or description"
                          placeholder="Filter by name or description"
                          value={search}
                          onChange={(_event, value) => setSearch(value)}
                          onClear={() => setSearch('')}
                        />
                      </FlexItem>
                    </Flex>
                  </StackItem>
                </Stack>
              </StackItem>
              {selectedName && !selectedProject && (
                <Alert isInline variant="warning" title="Selected project is no longer available">
                  Choose another project.
                </Alert>
              )}
              <StackItem className="odh-working-project-selector__project-list-wrap">
                {visibleProjects.length === 0 ? (
                  <Bullseye className="odh-working-project-selector__no-results">
                    <EmptyState
                      icon={SearchIcon}
                      headingLevel="h3"
                      titleText="No results found"
                      variant="lg"
                      data-testid="working-project-no-results"
                    >
                      <EmptyStateBody>Adjust your filters and try again.</EmptyStateBody>
                    </EmptyState>
                  </Bullseye>
                ) : (
                  <DataList
                    aria-label="Available projects"
                    className="odh-working-project-selector__project-list"
                    gridBreakpoint="none"
                    selectedDataListItemId={selectedName}
                    onSelectDataListItem={changeSelectedProject}
                    onSelectableRowChange={changeSelectedProject}
                  >
                    {visibleProjects.map(({ name, displayName }) => (
                      <DataListItem
                        key={name}
                        id={name}
                        aria-labelledby={`working-project-${name}`}
                        aria-describedby={
                          manualFallback || getProjectDescription?.(name)
                            ? `working-project-description-${name}`
                            : undefined
                        }
                        data-testid={`working-project-option-${name}`}
                      >
                        <DataListItemRow>
                          <DataListItemCells
                            dataListCells={[
                              <DataListCell key="project" wrapModifier="breakWord">
                                <Stack>
                                  <Flex alignItems={{ default: 'alignItemsCenter' }}>
                                    <FlexItem>
                                      {manualFallback ? (
                                        <>
                                          <Content component="p" id={`working-project-${name}`}>
                                            {displayName || name}
                                          </Content>
                                          {displayName && displayName !== name && (
                                            <Content
                                              component="small"
                                              className="pf-v6-u-text-color-subtle"
                                            >
                                              {name}
                                            </Content>
                                          )}
                                        </>
                                      ) : (
                                        <strong id={`working-project-${name}`}>
                                          {displayName || name}
                                        </strong>
                                      )}
                                    </FlexItem>
                                    {isAiProject?.(name) && <FlexItem>{aiLabel}</FlexItem>}
                                  </Flex>
                                  {(manualFallback || getProjectDescription?.(name)) && (
                                    <Content
                                      component="small"
                                      className="pf-v6-u-text-color-subtle"
                                    >
                                      <TruncatedText
                                        maxLines={2}
                                        tooltipMaxLines={20}
                                        content={getProjectDescription?.(name) || 'No description'}
                                        id={`working-project-description-${name}`}
                                        data-testid={`working-project-description-${name}`}
                                      />
                                    </Content>
                                  )}
                                </Stack>
                              </DataListCell>,
                              <DataListCell
                                key="selection"
                                isFilled={false}
                                isIcon={Boolean(getProjectDescription?.(name))}
                                className="odh-working-project-selector__selection"
                              >
                                {selectedName === name && (
                                  <Flex
                                    alignItems={{ default: 'alignItemsCenter' }}
                                    className="pf-v6-u-h-100 pf-v6-u-text-color-brand"
                                  >
                                    <FlexItem>
                                      <CheckIcon aria-label="Selected project" />
                                    </FlexItem>
                                  </Flex>
                                )}
                              </DataListCell>,
                            ]}
                          />
                        </DataListItemRow>
                      </DataListItem>
                    ))}
                  </DataList>
                )}
              </StackItem>
            </>
          )}
        </Stack>
      </ModalBody>
      <WorkingProjectSelectorFooter
        isEmptyProjectList={shouldShowEmptyProjectState}
        showEmptyListClose={typeof emptyListContent === 'string'}
        manualFallback={manualFallback}
        showManualEmptyContent={showManualEmptyContent}
        canSelectProject={canSelectProject}
        status={status}
        projects={projects}
        selectedProject={selectedProject}
        selectedName={selectedName}
        activeProject={activeProject}
        selecting={selecting}
        hasUserSelectedProject={hasUserSelectedProject}
        isActiveProjectSelected={isActiveProjectSelected}
        selectionError={selectionError}
        onSubmit={submitSelection}
        onClose={close}
        onCreateProject={onCreateProject}
        onAddProject={onAddProject}
      />
    </Modal>
  );
};

export default WorkingProjectSelector;
