import * as React from 'react';
import { Button, Form, FormGroup, TextArea, TextInput } from '@patternfly/react-core';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import ContentModal from '@odh-dashboard/ui-core/components/ContentModal';
import { WhosMyAdministrator } from '@odh-dashboard/ui-core';
import { useHostApi } from '@odh-dashboard/plugin-core';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { useTrackEvent } from '@odh-dashboard/analytics/react';

const createProjectResource: AccessReviewResourceAttributes = {
  group: 'project.openshift.io',
  resource: 'projectrequests',
  verb: 'create',
};

type NewProjectButtonProps = {
  onProjectCreated?: (projectName: string) => void;
};

const NewProjectButton: React.FC<NewProjectButtonProps> = ({ onProjectCreated }) => {
  const { createProject } = useHostApi();
  const supportsProjectCreation = createProject !== undefined;
  const trackEvent = useTrackEvent();
  const [allowCreate, rbacLoaded] = useAccessReview(createProjectResource, supportsProjectCreation);
  const [open, setOpen] = React.useState(false);
  const [displayName, setDisplayName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error>();

  if (!supportsProjectCreation) {
    return (
      <WhosMyAdministrator
        leadText="Ask your administrator for access to an existing deployment namespace."
        linkTestId="create-project-admin-help"
        contentTestId="create-project-admin-help-content"
      />
    );
  }

  const resetForm = () => {
    setDisplayName('');
    setDescription('');
    setError(undefined);
  };

  const handleClose = () => {
    setOpen(false);
    resetForm();
  };

  const safeTrackEvent = (...args: Parameters<typeof trackEvent>) => {
    try {
      trackEvent(...args);
    } catch {
      // Telemetry must not block modal cleanup or API error handling.
    }
  };

  const handleCancel = () => {
    if (submitting) {
      return;
    }
    safeTrackEvent('create_project_canceled', {});
    handleClose();
  };

  const handleSubmit = async () => {
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      return;
    }
    setSubmitting(true);
    setError(undefined);
    let projectName: string;
    try {
      projectName = await createProject(trimmedName, description);
    } catch (e) {
      const err = e instanceof Error ? e : new Error('Failed to create project');
      safeTrackEvent('create_project_submitted', { outcome: 'error' });
      setError(err);
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
    safeTrackEvent('create_project_submitted', { outcome: 'success' });
    handleClose();
    onProjectCreated?.(projectName);
  };

  if (!rbacLoaded) {
    return null;
  }

  if (!allowCreate) {
    return (
      <WhosMyAdministrator
        leadText="To request a new project, contact your administrator."
        linkTestId="create-project-admin-help"
        contentTestId="create-project-admin-help-content"
      />
    );
  }

  return (
    <>
      <Button data-testid="create-project" variant="primary" onClick={() => setOpen(true)}>
        Create project
      </Button>
      {open ? (
        <ContentModal
          title="Create project"
          onClose={handleCancel}
          variant="small"
          error={error}
          alertTitle="Failed to create project"
          contents={
            <Form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmit();
              }}
            >
              <FormGroup label="Name" isRequired fieldId="create-project-name">
                <TextInput
                  id="create-project-name"
                  data-testid="create-project-name"
                  value={displayName}
                  onChange={(_e, value) => setDisplayName(value)}
                  isRequired
                  isDisabled={submitting}
                />
              </FormGroup>
              <FormGroup label="Description" fieldId="create-project-description">
                <TextArea
                  id="create-project-description"
                  data-testid="create-project-description"
                  value={description}
                  onChange={(_e, value) => setDescription(value)}
                  isDisabled={submitting}
                />
              </FormGroup>
            </Form>
          }
          buttonActions={[
            {
              label: 'Create',
              variant: 'primary',
              dataTestId: 'create-project-submit',
              onClick: handleSubmit,
              isDisabled: !displayName.trim() || submitting,
              isLoading: submitting,
            },
            {
              label: 'Cancel',
              variant: 'link',
              onClick: handleCancel,
              isDisabled: submitting,
            },
          ]}
        />
      ) : null}
    </>
  );
};

export default NewProjectButton;
