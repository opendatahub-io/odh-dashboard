import React from 'react';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  FormHelperText,
  Grid,
  GridItem,
  HelperText,
  HelperTextItem,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { useLocation } from 'react-router-dom';
import { z } from 'zod';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import type {
  InitialWizardFormData,
  WizardField,
  WizardFormData,
  WizardStateOverrides,
} from '@odh-dashboard/model-serving/shared/types/form-data';
import { isLLMInferenceServiceActive } from '@odh-dashboard/llmd-serving/formUtils';
import { ModelDeploymentMode } from '~/app/types/event-tracking';
import { MAAS_DEFAULT_GATEWAY } from './maasDeploymentTransformer';
import { MAAS_GATEWAYS_FIELD_ID, isMaaSGateway } from './MaaSGatewayField';
import { useMaaSAudiencePermission } from './useMaaSAudiencePermission';
import {
  endMaaSPublishTrackingSession,
  isDeploymentWizardPath,
  startMaaSPublishTrackingSession,
  updateMaaSPublishTrackingSession,
} from './maasPublishTracking';

export type MaaSFieldValue = {
  isChecked: boolean;
};

export const maasFieldSchema = z.object({
  isChecked: z.boolean(),
});

const setMaaSFieldData = (value: MaaSFieldValue): MaaSFieldValue => value;
const getInitialMaaSFieldData = (value?: MaaSFieldValue): MaaSFieldValue =>
  value ?? { isChecked: false };

const isMaaSFieldValue = (value: unknown): value is MaaSFieldValue =>
  value != null &&
  typeof value === 'object' &&
  'isChecked' in value &&
  typeof value.isChecked === 'boolean';

const isGatewaySelectionState = (
  value: unknown,
): value is { selections?: { name: string; namespace: string }[] } =>
  !!value &&
  typeof value === 'object' &&
  (!('selections' in value) ||
    (Array.isArray(value.selections) &&
      value.selections.every(
        (selection) =>
          !!selection &&
          typeof selection === 'object' &&
          'name' in selection &&
          typeof selection.name === 'string' &&
          'namespace' in selection &&
          typeof selection.namespace === 'string',
      )));

type MaaSTrackingDependencies = {
  addedAsMaas: boolean;
  isEditing?: boolean;
  accessEditorDeployment?: InitialWizardFormData['accessEditorDeployment'];
};

const resolveMaaSTrackingDependencies = (
  formData: WizardFormData['state'],
  initialData?: InitialWizardFormData,
): MaaSTrackingDependencies => {
  const raw: unknown = formData['maas/save-as-maas-checkbox'];
  return {
    addedAsMaas: isMaaSFieldValue(raw) ? raw.isChecked : false,
    isEditing: initialData?.isEditing,
    accessEditorDeployment: initialData?.accessEditorDeployment,
  };
};

/**
 * Keeps a subscribed-users tracking session alive for the whole wizard while this field is
 * active (not only while the Advanced settings step is mounted). Only the wizard
 * records a cancel when it closes without a publish attempt.
 */
const useMaaSPublishTrackingSession = (
  dependencies?: MaaSTrackingDependencies,
): { data: null; loaded: true } => {
  const location = useLocation();
  const trackEvent = useTrackEvent();
  const isWizardEdit = Boolean(
    location.state?.existingDeployment || location.state?.initialData?.isEditing,
  );
  const isEditing = dependencies?.isEditing || isWizardEdit;
  const mode = isEditing ? ModelDeploymentMode.EDIT : ModelDeploymentMode.CREATE;
  const addedAsMaas = dependencies?.addedAsMaas ?? false;
  const isAccessEditor = !!dependencies?.accessEditorDeployment;

  // Repeated starts update the session without resetting completion state.
  // Changing the tracking callback must not end the session.
  React.useEffect(() => {
    startMaaSPublishTrackingSession(mode, trackEvent);
  }, [mode, trackEvent]);

  React.useEffect(() => {
    updateMaaSPublishTrackingSession(addedAsMaas);
  }, [addedAsMaas]);

  React.useEffect(
    () => () => {
      endMaaSPublishTrackingSession(
        isAccessEditor || !isDeploymentWizardPath(window.location.pathname),
        {
          trackCancel: !isAccessEditor,
        },
      );
    },
    [isAccessEditor],
  );

  return { data: null, loaded: true };
};

type MaaSFieldProps = {
  id: string;
  value?: MaaSFieldValue;
  initialValue?: MaaSFieldValue;
  dependencies?: MaaSTrackingDependencies;
  onChange: (value: MaaSFieldValue) => void;
  isDisabled?: boolean;
};

const audienceOptions = [
  {
    key: 'project-members',
    title: 'Project members',
    description: 'Available within the UI to users with access to this project.',
    isMaaS: false,
  },
  {
    key: 'subscribed-users',
    title: 'Subscribed users',
    description:
      'Available as a service (MaaS) to users with an admin-assigned subscription and authorization policy.',
    isMaaS: true,
  },
];

const MaaSField: React.FC<MaaSFieldProps> = ({
  id,
  value,
  initialValue,
  dependencies,
  onChange,
  isDisabled,
}) => {
  const groupId = React.useId();
  const isCurrentlySubscribed = initialValue?.isChecked ?? false;
  const permission = useMaaSAudiencePermission(
    dependencies?.accessEditorDeployment,
    isCurrentlySubscribed,
  );
  let permissionMessage = 'Checking permissions to change user access.';
  if (permission.error) {
    permissionMessage = 'Unable to check permissions to change user access.';
  } else if (permission.loaded) {
    permissionMessage = 'You do not have permission to change who can access this model.';
  }

  return (
    <>
      <Grid hasGutter span={12} md={6} role="radiogroup" aria-label="Users">
        {audienceOptions.map(({ key, title, description, isMaaS }) => {
          const radioId = `${groupId}-${key}`;
          const titleId = `${radioId}-title`;
          const descriptionId = `${radioId}-description`;
          const disabled = isDisabled || (isMaaS !== isCurrentlySubscribed && !permission.allowed);

          return (
            <GridItem key={key}>
              <Card
                isSelectable
                isSelected={Boolean(value?.isChecked) === isMaaS}
                isDisabled={disabled}
                isFullHeight
                data-testid={`${key}-card`}
              >
                <CardHeader
                  selectableActions={{
                    selectableActionId: radioId,
                    selectableActionAriaLabelledby: titleId,
                    name: groupId,
                    variant: 'single',
                    hasNoOffset: true,
                    onChange: () => {
                      if (!disabled) {
                        onChange({ isChecked: isMaaS });
                      }
                    },
                    selectableActionProps: {
                      'aria-describedby': descriptionId,
                      'data-testid': isMaaS ? id : 'project-members-radio',
                    },
                  }}
                >
                  <CardTitle id={titleId}>{title}</CardTitle>
                </CardHeader>
                <CardBody id={descriptionId}>{description}</CardBody>
              </Card>
            </GridItem>
          );
        })}
      </Grid>
      {!permission.allowed && (
        <FormHelperText>
          <HelperText>
            <HelperTextItem>
              {permissionMessage}
              {permission.error && (
                <>
                  {' '}
                  <Button variant="link" isInline onClick={() => void permission.retry()}>
                    Retry permission check
                  </Button>
                </>
              )}
            </HelperTextItem>
          </HelperText>
        </FormHelperText>
      )}
    </>
  );
};

export type MaaSFieldType = WizardField<MaaSFieldValue, null, MaaSTrackingDependencies>;

export const MaaSEndpointFieldWizardField: MaaSFieldType = {
  id: 'maas/save-as-maas-checkbox',
  parentId: 'model-users',
  step: 'advancedOptions',
  type: 'addition',
  isActive: isLLMInferenceServiceActive,
  reducerFunctions: {
    setFieldData: setMaaSFieldData,
    getInitialFieldData: getInitialMaaSFieldData,
    validationSchema: maasFieldSchema,
    resolveDependencies: resolveMaaSTrackingDependencies,
    getFieldOverrides: (fieldValue, wizardState) => {
      const overrides: WizardStateOverrides = {};
      const discoveredGateways = Array.isArray(wizardState[MAAS_GATEWAYS_FIELD_ID])
        ? wizardState[MAAS_GATEWAYS_FIELD_ID].filter(isMaaSGateway)
        : [];
      const gatewayState = wizardState['llmd-serving/gateway'];
      const selectedGateways = new Set(
        (isGatewaySelectionState(gatewayState) ? gatewayState.selections : [])?.map(
          (gateway) => `${gateway.name} | ${gateway.namespace}`,
        ) ?? [],
      );
      if (fieldValue.isChecked) {
        overrides.modelAvailability = {
          isDisabled: true,
          forceSaveAsAiAsset: true,
          isMaaSSubscriptionSelected: true,
        };
        overrides.tokenAuthentication = {
          isDisabled: true,
          disabledHelperText:
            'Token authentication does not apply to models published for subscribed users. Access is managed with API keys instead. Manage API keys in Gen AI Studio.',
        };
        overrides['llmd-serving/gateway'] = {
          isDisabled: true,
          selections: [MAAS_DEFAULT_GATEWAY],
          // Clear Project-members hiding so the locked MaaS gateway chip/warning can show
          hiddenOptions: undefined,
          disabledTooltip:
            'Models available as a service (MaaS) are automatically routed through the maas-default-gateway | openshift-ingress gateway.',
          labelHelpPopover: {
            content: (
              <Stack hasGutter>
                <StackItem>
                  Select the gateway through which users can access model deployments.
                </StackItem>
                <StackItem>
                  Models available as a service (<strong>MaaS</strong>) are automatically routed
                  through the <strong>maas-default-gateway | openshift-ingress</strong> gateway.
                </StackItem>
              </Stack>
            ),
          },
        };
      } else {
        overrides.modelAvailability = {
          isDisabled: false,
          forceSaveAsAiAsset: false,
          isMaaSSubscriptionSelected: false,
        };
        overrides['llmd-serving/gateway'] = {
          hiddenOptions: [
            MAAS_DEFAULT_GATEWAY,
            ...discoveredGateways.filter(
              (gateway) =>
                gateway.maas && !selectedGateways.has(`${gateway.name} | ${gateway.namespace}`),
            ),
          ],
          disabledTooltip: undefined,
          labelHelpPopover: undefined,
          labelOverrides: undefined,
        };
      }
      return overrides;
    },
  },
  component: MaaSField,
  externalDataHook: useMaaSPublishTrackingSession,
  getReviewSections: (value) => [
    {
      title: 'Advanced settings',
      items: [
        {
          key: 'maas-endpoint-enabled',
          label: 'MaaS endpoint',
          value: () => (value.isChecked ? 'Yes' : 'No'),
        },
      ],
    },
  ],
};
