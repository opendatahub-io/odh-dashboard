import React from 'react';
import {
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  Alert,
  Button,
  HelperText,
  HelperTextItem,
  Stack,
  StackItem,
  Flex,
  FlexItem,
  Skeleton,
  Tooltip,
} from '@patternfly/react-core';
import { CheckCircleIcon } from '@patternfly/react-icons';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useProjectChangeHandler,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports -- reusing existing DeleteModal pattern
import DeleteModal from '@odh-dashboard/internal/pages/projects/components/DeleteModal';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { useNIMSettingsAccessAllowed } from './useNIMSettingsAccessAllowed';
import NIMAccountStatusAlerts from './NIMAccountStatusAlerts';
import NIMApiKeyModal from './NIMApiKeyModal';
import useNIMAccountStatus, { NIMAccountStatus } from '../../api/accounts/hooks';
import { deleteNIMResources } from '../../api/accounts/api';
import {
  fireNimAccountRemoved,
  NimFailureCategory,
  type NimAccountRemovedProperties,
} from '../../tracking/nimTrackingConstants';

const NIM_DESCRIPTION =
  'NVIDIA NIM, part of NVIDIA AI Enterprise, is a set of easy-to-use microservices designed ' +
  'for secure, reliable deployment of high-performance AI model inferencing across the cloud, ' +
  'data center and workstations. Supporting a wide range of AI models, including open-source ' +
  'community and NVIDIA AI Foundation models, it ensures seamless, scalable AI inferencing, ' +
  'on-premises or in the cloud, leveraging industry standard APIs.';

const NO_PERMISSION_ADD_TOOLTIP =
  "You don't have permission to add a personal API key in this project. To request access, contact your project administrator.";
const NO_PERMISSION_REMOVE_TOOLTIP =
  "You don't have permission to remove a personal API key in this project. To request access, contact your project administrator.";

const DELETE_POLL_INTERVAL_MS = 1000;
const DELETE_POLL_TIMEOUT_MS = 10_000;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const NIMProjectChangeHandler: React.FC<{
  namespace: string;
  activeProjectName?: string;
  activeProjectDisplayName?: string;
  onConfirmed: () => void;
  onCancelled: () => void;
}> = ({ namespace, activeProjectName, activeProjectDisplayName, onConfirmed, onCancelled }) => {
  const { requestProjectChange, selectProject } = useWorkingProject();

  useProjectChangeHandler(() => ({
    description: (
      <>
        To continue, switch your working project from{' '}
        <strong>{activeProjectDisplayName || activeProjectName || 'current project'}</strong> to{' '}
        <strong>{namespace}</strong>. The change will be made in the project you are viewing.
      </>
    ),
    onCancel: onCancelled,
    titleIconVariant: undefined,
    confirmLabel: 'Switch and continue',
    cancelLabel: 'Cancel',
    reopenSelectorOnCancel: false,
    onConfirm: async () => {
      await selectProject({ name: namespace });
      onConfirmed();
    },
  }));

  React.useLayoutEffect(() => {
    void requestProjectChange?.({ name: namespace });
  }, [namespace, requestProjectChange]);

  return null;
};

type NIMSettingsCardProps = {
  namespace: string;
};

const NIMSettingsCard: React.FC<NIMSettingsCardProps> = ({ namespace }) => {
  const trackEvent = useTrackEvent();
  const { status, errorMessages, loadError, refresh, startRevalidation } =
    useNIMAccountStatus(namespace);

  const { loaded: accessReviewLoaded, allowed } = useNIMSettingsAccessAllowed(namespace);

  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = React.useState(false);
  const { activeProject } = useWorkingProject();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = React.useState(false);
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<Error>();

  const deletePollSettledRef = React.useRef(false);
  const isDeletePollSettled = React.useCallback(() => deletePollSettledRef.current, []);

  const handleApiKeyModalOpen = React.useCallback(() => {
    if (!unifiedProjectSelectorEnabled || activeProject?.name === namespace) {
      setIsApiKeyModalOpen(true);
      return;
    }
    setProjectChangeRequested(true);
  }, [activeProject?.name, namespace, unifiedProjectSelectorEnabled]);

  const handleRemoveClick = React.useCallback(() => {
    if (!unifiedProjectSelectorEnabled || activeProject?.name === namespace) {
      setIsDeleteModalOpen(true);
      return;
    }
    setProjectChangeRequested(true);
  }, [activeProject?.name, namespace, unifiedProjectSelectorEnabled]);
  const hasTrackedDeleteRef = React.useRef(false);
  const trackDeleteRemoved = React.useCallback(
    (properties: NimAccountRemovedProperties) => {
      if (hasTrackedDeleteRef.current) {
        return;
      }
      hasTrackedDeleteRef.current = true;
      fireNimAccountRemoved(trackEvent, properties);
    },
    [trackEvent],
  );
  const stopPollingDeleteStatus = React.useCallback((error?: Error) => {
    deletePollSettledRef.current = true;
    setDeleteError(error);
    setIsDeleting(false);
  }, []);
  React.useEffect(
    () => () => {
      deletePollSettledRef.current = true;
    },
    [],
  );

  const handleRemoveConfirm = React.useCallback(async () => {
    setIsDeleting(true);
    setDeleteError(undefined);
    hasTrackedDeleteRef.current = false;
    deletePollSettledRef.current = false;
    try {
      await deleteNIMResources(namespace);
    } catch (e) {
      const error = e instanceof Error ? e : new Error('Failed to remove NIM.');
      stopPollingDeleteStatus(error);
      trackDeleteRemoved({
        outcome: TrackingOutcome.submit,
        success: false,
        error: NimFailureCategory.DELETE_FAILED,
      });
      return;
    }

    const deadline = Date.now() + DELETE_POLL_TIMEOUT_MS;

    const finishDeleteTimeout = (): void => {
      stopPollingDeleteStatus(new Error('NIM resources were not deleted in time.'));
      trackDeleteRemoved({
        outcome: TrackingOutcome.submit,
        success: false,
        error: NimFailureCategory.DELETE_TIMEOUT,
      });
    };

    const pollDeleteStatus = async (): Promise<void> => {
      while (!isDeletePollSettled()) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          finishDeleteTimeout();
          return;
        }

        try {
          const result = await Promise.race([
            refresh(),
            sleep(remainingMs).then(() => 'deadline' as const),
          ]);
          if (isDeletePollSettled()) {
            return;
          }

          if (result === 'deadline') {
            finishDeleteTimeout();
            return;
          }

          if (!result) {
            stopPollingDeleteStatus();
            setIsDeleteModalOpen(false);
            trackDeleteRemoved({
              outcome: TrackingOutcome.submit,
              success: true,
            });
            return;
          }
        } catch (e) {
          if (isDeletePollSettled()) {
            return;
          }

          const error = e instanceof Error ? e : new Error('Failed to remove NIM.');
          stopPollingDeleteStatus(error);
          trackDeleteRemoved({
            outcome: TrackingOutcome.submit,
            success: false,
            error: NimFailureCategory.DELETE_FAILED,
          });
          return;
        }

        const waitMs = Math.min(DELETE_POLL_INTERVAL_MS, deadline - Date.now());
        if (waitMs <= 0) {
          finishDeleteTimeout();
          return;
        }

        await sleep(waitMs);
        if (isDeletePollSettled()) {
          return;
        }
      }
    };

    void pollDeleteStatus();
  }, [namespace, refresh, stopPollingDeleteStatus, trackDeleteRemoved, isDeletePollSettled]);

  const renderFooterContent = () => {
    if (!accessReviewLoaded || (status === NIMAccountStatus.LOADING && !loadError)) {
      return <Skeleton data-testid="nim-permissions-loading" height="35px" width="250px" />;
    }

    if (loadError) {
      return (
        <Alert variant="danger" isInline title="Unable to load NVIDIA NIM account">
          NVIDIA NIM account information could not be loaded for this project. Ask your project
          administrator to verify that you have permission to view NIM accounts, then try again.
        </Alert>
      );
    }

    const enableButton = (
      <Button
        variant="tertiary"
        isAriaDisabled={!allowed}
        onClick={handleApiKeyModalOpen}
        data-testid="nim-enable-button"
      >
        Add personal API key
      </Button>
    );

    const managementButtons = (
      <Flex>
        <FlexItem>
          <Tooltip
            content={
              !allowed
                ? NO_PERMISSION_REMOVE_TOOLTIP
                : 'Remove the NVIDIA NIM account and API key from this project'
            }
          >
            <Button
              variant="tertiary"
              isAriaDisabled={!allowed}
              onClick={handleRemoveClick}
              data-testid="nim-remove-button"
            >
              Remove
            </Button>
          </Tooltip>
        </FlexItem>
        <FlexItem>
          <Tooltip
            content={
              !allowed
                ? NO_PERMISSION_ADD_TOOLTIP
                : 'Enter a new NVIDIA personal API key and reconfigure the NIM account in this project to use it'
            }
          >
            <Button
              variant="link"
              isAriaDisabled={!allowed}
              onClick={handleApiKeyModalOpen}
              data-testid="nim-replace-key-button"
            >
              Replace key
            </Button>
          </Tooltip>
        </FlexItem>
      </Flex>
    );

    switch (status) {
      case NIMAccountStatus.NOT_FOUND:
        return !allowed ? (
          <Tooltip content={NO_PERMISSION_ADD_TOOLTIP}>{enableButton}</Tooltip>
        ) : (
          enableButton
        );
      case NIMAccountStatus.READY:
        return (
          <Stack hasGutter>
            <StackItem>
              <HelperText>
                <HelperTextItem icon={<CheckCircleIcon />} variant="success">
                  Your personal API key is saved.
                </HelperTextItem>
              </HelperText>
            </StackItem>
            <StackItem>{managementButtons}</StackItem>
          </Stack>
        );
      case NIMAccountStatus.PENDING:
      case NIMAccountStatus.ERROR:
        return (
          <Stack hasGutter>
            {!(isApiKeyModalOpen && status === NIMAccountStatus.PENDING) && (
              <StackItem>
                <NIMAccountStatusAlerts status={status} errorMessages={errorMessages} />
              </StackItem>
            )}
            <StackItem>{managementButtons}</StackItem>
          </Stack>
        );
      default:
        return null;
    }
  };

  return (
    <>
      {projectChangeRequested && (
        <NIMProjectChangeHandler
          namespace={namespace}
          activeProjectName={activeProject?.name}
          activeProjectDisplayName={activeProject?.displayName}
          onConfirmed={() => {
            setProjectChangeRequested(false);
            setIsApiKeyModalOpen(true);
          }}
          onCancelled={() => setProjectChangeRequested(false)}
        />
      )}
      <Card style={{ maxWidth: '675px' }} data-testid="nim-settings-card">
        <CardHeader>
          <CardTitle>NVIDIA NIM</CardTitle>
        </CardHeader>
        <CardBody>{NIM_DESCRIPTION}</CardBody>
        <CardFooter>{renderFooterContent()}</CardFooter>
      </Card>

      {isApiKeyModalOpen && (
        <NIMApiKeyModal
          onClose={() => setIsApiKeyModalOpen(false)}
          namespace={namespace}
          refresh={refresh}
          startRevalidation={startRevalidation}
          accountStatus={status}
        />
      )}

      {isDeleteModalOpen && (
        <DeleteModal
          title="Remove NVIDIA NIM?"
          onClose={() => {
            setIsDeleteModalOpen(false);
            setDeleteError(undefined);
          }}
          onDelete={handleRemoveConfirm}
          submitButtonLabel="Remove"
          deleteName="Remove NVIDIA NIM"
          deleting={isDeleting}
          error={deleteError}
          typeConfirmationLabel="removal"
        >
          NVIDIA NIM will be disabled in this project. Existing NIM deployments will begin failing,
          and no new ones can be created in this project until a new API key is added.
        </DeleteModal>
      )}
    </>
  );
};

export default NIMSettingsCard;
