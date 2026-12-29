import React from 'react';
import { Form, Spinner } from '@patternfly/react-core';
import { useAccessReview, useHostApiInfra } from '@odh-dashboard/plugin-core';
import ContentModal from '@odh-dashboard/ui-core/components/ContentModal';
import { LABEL_SELECTOR_DASHBOARD_RESOURCE } from '@odh-dashboard/ui-core/utilities';
import { isEqual } from 'lodash-es';
import UsersAndAvailabilityForm from './UsersAndAvailabilityForm';
import { saveUsersAndAvailability, type AvailabilityEditor } from './saveUsersAndAvailability';
import { useTokenAuthenticationEditAccess } from './useTokenAuthenticationEditAccess';
import type { Deployment } from '../../../extension-points';
import type { UsersAndAvailabilitySettings } from '../../../extension-points/deployment-wizard';
import { resolveFieldValue, type InitialWizardFormData } from '../../shared/types/form-data';
import { ExternalDataLoader, type ExternalDataMap } from '../deploymentWizard/ExternalDataLoader';
import { getFieldDependencies, getStateKey } from '../deploymentWizard/dynamicFormUtils';
import { useExtractFormDataFromDeployment } from '../deploymentWizard/useExtractFormDataFromDeployment';
import { useModelDeploymentWizard } from '../deploymentWizard/useDeploymentWizard';
import { useUsersAndAvailabilityValidation } from '../deploymentWizard/useDeploymentWizardValidation';
import { canConfirmTokenAuthOff } from '../deploymentWizard/fields/TokenAuthenticationField';
import { useWizardFieldApply } from '../deploymentWizard/useWizardFieldApply';
import { useWizardFieldPreDeploy } from '../deploymentWizard/deploying/useWizardFieldPreDeploy';
import { useWizardFieldPostDeploy } from '../deploymentWizard/deploying/useWizardFieldPostDeploy';

const modalTitle = 'Edit Users & Availability';
const modalTestId = 'edit-users-and-availability-modal';

type AvailabilityModalProps = {
  deployment: Deployment;
  editor: AvailabilityEditor;
  onClose: () => void;
};

const EditUsersAndAvailabilityContent: React.FC<
  AvailabilityModalProps & {
    initialData: InitialWizardFormData;
    authTokensAvailable: boolean;
  }
> = ({ deployment, editor, initialData, authTokensAvailable, onClose }) => {
  const { getSecretsByLabel } = useHostApiInfra();
  const [externalData, setExternalData] = React.useState<ExternalDataMap>({});
  const [editedFields, setEditedFields] = React.useState<ReadonlySet<string>>(() => new Set());
  const [saveError, setSaveError] = React.useState<Error>();
  const [isSaving, setIsSaving] = React.useState(false);
  const saving = React.useRef(false);

  const wizard = useModelDeploymentWizard(
    initialData,
    deployment.model.metadata.namespace,
    externalData,
  );
  const { state } = wizard;
  const fields = React.useMemo(
    () =>
      wizard.fields.filter(
        ({ parentId }) => parentId === 'model-users' || parentId === 'networking',
      ),
    [wizard.fields],
  );
  const fieldsReady = fields.every(
    ({ id, externalDataHook }) =>
      !externalDataHook ||
      (id in externalData && (externalData[id].loaded || externalData[id].loadError)),
  );
  const isValid = useUsersAndAvailabilityValidation(state, fields);
  const changedFields = fields.filter((field) => {
    const key = getStateKey(field);
    return (
      editedFields.has(key) &&
      !isEqual(
        resolveFieldValue(field, state),
        field.reducerFunctions.getInitialFieldData(
          initialData[key],
          field.id in externalData ? externalData[field.id].data : undefined,
          getFieldDependencies(field, state, initialData),
        ),
      )
    );
  });
  const audienceChanged = changedFields.some(({ parentId }) => parentId === 'model-users');
  const changedFieldIds = new Set(changedFields.map(({ id }) => id));
  const fieldIdsToApply = new Set(
    fields
      .filter(
        ({ id, parentId }) =>
          changedFieldIds.has(id) || (audienceChanged && parentId === 'networking'),
      )
      .map(({ id }) => id),
  );

  const { modelAvailability, tokenAuthentication, canCreateRoleBindings } = state;
  const requiredOnUnpublish = audienceChanged ? tokenAuthentication.requiredOnUnpublish : undefined;
  const checkingRoleBindingAccess =
    requiredOnUnpublish !== undefined && !wizard.loaded.advancedOptionsLoaded;
  const unpublishingWithoutSavedTokens =
    requiredOnUnpublish !== undefined && !initialData.tokenAuthentication?.length;
  const tokenEditAccess = useTokenAuthenticationEditAccess(
    deployment.model.metadata.namespace,
    initialData.tokenAuthentication,
    authTokensAvailable && !tokenAuthentication.isDisabled,
  );
  const canEditTokenAuthentication =
    tokenEditAccess.allowed &&
    !checkingRoleBindingAccess &&
    (!unpublishingWithoutSavedTokens || canCreateRoleBindings);
  let tokenAuthUnavailableMessage: string | undefined;
  if (!authTokensAvailable) {
    tokenAuthUnavailableMessage = 'Token authentication settings are unavailable.';
  } else if (!tokenAuthentication.isDisabled && !canEditTokenAuthentication) {
    if (tokenEditAccess.checking || checkingRoleBindingAccess) {
      tokenAuthUnavailableMessage = 'Checking permissions to manage token authentication.';
    } else if (tokenEditAccess.error) {
      tokenAuthUnavailableMessage = 'Unable to check permissions to manage token authentication.';
    } else if (unpublishingWithoutSavedTokens && !canCreateRoleBindings) {
      tokenAuthUnavailableMessage =
        'Creating a serving token requires permission to create role bindings in this project.';
    } else {
      tokenAuthUnavailableMessage = 'You do not have permission to manage token authentication.';
    }
  }
  const availabilityChanged =
    modelAvailability.data.saveAsAiAsset !==
      (initialData.modelAvailability?.saveAsAiAsset ?? true) ||
    (modelAvailability.data.useCase ?? '') !== (initialData.modelAvailability?.useCase ?? '');
  const tokens = (tokenAuthentication.data ?? []).filter(
    ({ k8sName }) =>
      requiredOnUnpublish === undefined ||
      (canEditTokenAuthentication && tokenEditAccess.permissions.create) ||
      !!k8sName,
  );
  const canConfirmAuthOff =
    canEditTokenAuthentication && canConfirmTokenAuthOff(tokenEditAccess.permissions);
  const requireTokenAuthentication =
    requiredOnUnpublish !== undefined && (requiredOnUnpublish || !canConfirmAuthOff);
  const awaitingAuthOffConfirmation =
    requiredOnUnpublish === true && canConfirmAuthOff && tokens.length === 0;
  const shouldSaveTokenAuth =
    canEditTokenAuthentication &&
    ((requiredOnUnpublish === false && canConfirmAuthOff) ||
      !isEqual(tokens, initialData.tokenAuthentication ?? []));
  const settings: UsersAndAvailabilitySettings = {
    ...(modelAvailability.showField &&
    modelAvailability.isGenAiEnabled &&
    (audienceChanged || (!modelAvailability.isDisabled && availabilityChanged))
      ? { modelAvailability: modelAvailability.data }
      : {}),
    ...(shouldSaveTokenAuth ? { tokenAuthentication: tokens } : {}),
    ...(requireTokenAuthentication && { requireTokenAuthentication: true }),
  };

  const { applyAllFieldDataFn, applyExtensionsLoaded, applyExtensionErrors } = useWizardFieldApply(
    state,
    undefined,
    fieldIdsToApply,
  );
  const { runPreDeploy, preDeployExtensionsLoaded } = useWizardFieldPreDeploy(
    state,
    changedFieldIds,
  );
  const { runPostDeploy, postDeployExtensionsLoaded, postDeployExtensionErrors } =
    useWizardFieldPostDeploy(state, {
      fieldIds: changedFieldIds,
      throwOnError: true,
    });
  const loadError = applyExtensionErrors.at(0) ?? postDeployExtensionErrors.at(0);
  const canSave =
    wizard.loaded.externalDataLoaded &&
    fieldsReady &&
    !awaitingAuthOffConfirmation &&
    !(
      requiredOnUnpublish !== undefined &&
      (tokenEditAccess.checking || checkingRoleBindingAccess)
    ) &&
    isValid &&
    (Object.keys(settings).length > 0 || changedFieldIds.size > 0) &&
    !loadError &&
    applyExtensionsLoaded &&
    preDeployExtensionsLoaded &&
    postDeployExtensionsLoaded;

  const close = () => {
    if (!saving.current) {
      onClose();
    }
  };
  const save = async () => {
    if (!canSave || saving.current) {
      return;
    }
    saving.current = true;
    setIsSaving(true);
    setSaveError(undefined);
    try {
      await saveUsersAndAvailability({
        deployment,
        editor,
        settings,
        applyFields: applyAllFieldDataFn,
        runPreDeploy,
        runPostDeploy,
        canEditTokenAuthentication,
        existingAuthTokens: initialData.existingAuthTokens?.filter(({ metadata }) =>
          initialData.tokenAuthentication?.some(({ k8sName }) => k8sName === metadata.name),
        ),
        listSecrets: (project) => getSecretsByLabel(LABEL_SELECTOR_DASHBOARD_RESOURCE, project),
      });
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error : new Error(String(error)));
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  return (
    <ContentModal
      title={modalTitle}
      dataTestId={modalTestId}
      variant="large"
      onClose={close}
      error={saveError ?? loadError}
      alertTitle={
        loadError ? 'Unable to load deployment settings' : 'Unable to save users and availability'
      }
      buttonActions={[
        {
          label: 'Save',
          onClick: save,
          variant: 'primary',
          isDisabled: !canSave || isSaving,
          isLoading: isSaving,
        },
        { label: 'Cancel', onClick: close, variant: 'link', isDisabled: isSaving },
      ]}
      contents={
        <>
          <ExternalDataLoader
            fields={fields}
            initialData={wizard.initialData}
            formState={state}
            setExternalData={setExternalData}
            dispatch={wizard.dispatch}
          />
          <Form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset className="pf-v6-c-form__fieldset" disabled={isSaving}>
              <UsersAndAvailabilityForm
                externalData={externalData}
                allowCreate={canCreateRoleBindings}
                tokenPermissions={tokenEditAccess.permissions}
                tokenAuthUnavailableMessage={tokenAuthUnavailableMessage}
                wizardState={{
                  ...wizard,
                  state: {
                    ...state,
                    tokenAuthentication: {
                      ...tokenAuthentication,
                      data: tokens,
                      requiredOnUnpublish:
                        requiredOnUnpublish === undefined ? undefined : requireTokenAuthentication,
                    },
                  },
                  fields,
                  dispatch: (action) => {
                    if (action.type === 'setFieldData') {
                      setEditedFields((previous) => new Set(previous).add(action.payload.id));
                    }
                    wizard.dispatch(action);
                  },
                }}
              />
            </fieldset>
          </Form>
        </>
      }
    />
  );
};

const EditUsersAndAvailabilityModal: React.FC<AvailabilityModalProps> = ({
  deployment,
  editor,
  onClose,
}) => {
  const [canListSecrets, secretAccessLoaded] = useAccessReview({
    resource: 'secrets',
    verb: 'list',
    namespace: deployment.model.metadata.namespace,
  });
  const { formData, loaded, errors, authTokensAvailable } = useExtractFormDataFromDeployment(
    deployment,
    { availabilityOnly: true, canListSecrets },
  );
  const loadError = errors?.[0];
  const isLoading = !loadError && (!loaded || !secretAccessLoaded);

  return !isLoading && formData ? (
    <EditUsersAndAvailabilityContent
      deployment={deployment}
      editor={editor}
      initialData={formData}
      authTokensAvailable={authTokensAvailable === true}
      onClose={onClose}
    />
  ) : (
    <ContentModal
      title={modalTitle}
      dataTestId={modalTestId}
      variant="large"
      onClose={onClose}
      contents={isLoading ? <Spinner aria-label="Loading deployment settings" /> : null}
      buttonActions={[{ label: 'Cancel', onClick: onClose, variant: 'link' }]}
      error={isLoading ? undefined : loadError ?? 'Deployment settings are unavailable.'}
      alertTitle="Unable to load deployment settings"
    />
  );
};

export default EditUsersAndAvailabilityModal;
