import React from 'react';
import {
  Alert,
  Button,
  Checkbox,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Split,
  SplitItem,
  Stack,
  StackItem,
  TextInput,
  ValidatedOptions,
  getUniqueId,
} from '@patternfly/react-core';
import { ExclamationCircleIcon, MinusCircleIcon, PlusCircleIcon } from '@patternfly/react-icons';
import * as _ from 'lodash-es';
import { z } from 'zod';
import type { ModelServerSelectField } from './ModelServerTemplateSelectField';
import type { ModelTypeField } from './ModelTypeSelectField';
import { DeploymentMethodFieldData } from './DeploymentMethodSelectField';
import { isTokenAuthFieldOverride } from '../../../shared/types/form-data';
import { useWizardFieldOverrides } from '../dynamicFormUtils';
import { showAuthWarning } from '../hooks/useAuthWarning';

// Schema
const tokenSchema = z.object({
  uuid: z.string(),
  displayName: z.string().min(1, 'Secret name is required'),
  k8sName: z.string().optional(),
  error: z.string().optional(),
});

export const tokenAuthenticationFieldSchema = z.array(tokenSchema);

type TokenSchemaType = z.infer<typeof tokenSchema>;
export type TokenAuthenticationFieldData = z.infer<typeof tokenAuthenticationFieldSchema>;

export const isValidTokenAuthentication = (
  value: unknown,
): value is TokenAuthenticationFieldData => {
  return tokenAuthenticationFieldSchema.safeParse(value).success;
};

// Hook
export type TokenAuthenticationFieldHook = {
  data: TokenAuthenticationFieldData | undefined;
  setData: (data: TokenAuthenticationFieldData) => void;
  shouldAutoCheck: boolean;
  isDisabled: boolean;
  disabledHelperText?: string;
};

export const useTokenAuthenticationField = (
  existingData?: TokenAuthenticationFieldData,
  modelType?: ModelTypeField,
  modelServer?: ModelServerSelectField,
  deploymentMethod?: DeploymentMethodFieldData,
  canCreateRoleBindings?: boolean,
): TokenAuthenticationFieldHook => {
  const tokenAuthOverrides = useWizardFieldOverrides(isTokenAuthFieldOverride, {
    modelType: { data: modelType?.data },
    modelServer: { data: modelServer?.data },
    deploymentMethod,
  });
  const shouldAutoCheck = React.useMemo(() => {
    return tokenAuthOverrides.some((override) => override.initialValue);
  }, [tokenAuthOverrides]);

  const initialData = React.useMemo(() => {
    if (shouldAutoCheck && !existingData && canCreateRoleBindings === true) {
      return [
        {
          uuid: getUniqueId('ml'),
          displayName: 'default-name',
          error: '',
        },
      ];
    }
    return existingData || [];
  }, [shouldAutoCheck, existingData, canCreateRoleBindings]);

  const [tokenAuthData, setTokenAuthData] = React.useState<
    TokenAuthenticationFieldData | undefined
  >(initialData);

  const initialDataRef = React.useRef(initialData);
  React.useEffect(() => {
    const isInitialDataDifferent = !_.isEqual(initialData, initialDataRef.current);
    if (isInitialDataDifferent) {
      initialDataRef.current = initialData;
      setTokenAuthData(initialData);
    }
  }, [initialData]);

  return {
    data: tokenAuthData,
    setData: setTokenAuthData,
    shouldAutoCheck,
    isDisabled: false,
  };
};

type TokenInputProps = {
  existingTokens: TokenAuthenticationFieldData;
  setTokens?: TokenAuthenticationFieldHook['setData'];
  newToken: TokenSchemaType;
  isEditDisabled: boolean;
  isRemoveDisabled: boolean;
  preserveSecretName: boolean;
};

const TokenInput: React.FC<TokenInputProps> = ({
  existingTokens,
  setTokens,
  newToken,
  isEditDisabled,
  isRemoveDisabled,
  preserveSecretName,
}) => {
  const checkDuplicates = (name: string): boolean => {
    const duplicates = existingTokens.filter((currentToken) => currentToken.displayName === name);
    return duplicates.length > 0;
  };

  const checkValid = (value: string) => {
    if (value.length === 0) {
      return 'Required';
    }
    if (checkDuplicates(value)) {
      return 'Duplicates are invalid';
    }
    return '';
  };

  return (
    <FormGroup label="Secret name" fieldId="service-account-form-name">
      <Split>
        <SplitItem isFilled>
          <TextInput
            value={newToken.displayName}
            isRequired
            type="text"
            id="service-account-form-name"
            data-testid="service-account-form-name"
            name="service-account-form-name"
            aria-describedby="service-account-form-name-helper"
            validated={newToken.error ? ValidatedOptions.error : ValidatedOptions.default}
            isDisabled={isEditDisabled}
            onChange={(e, value) => {
              const tokens = existingTokens.map((item) =>
                item.uuid === newToken.uuid
                  ? {
                      uuid: newToken.uuid,
                      ...(preserveSecretName ? { k8sName: newToken.k8sName } : {}),
                      displayName: value,
                      error: checkValid(value),
                    }
                  : item,
              );
              setTokens?.(tokens);
            }}
          />
          <FormHelperText>
            <HelperText>
              <HelperTextItem
                {...(newToken.error && { icon: <ExclamationCircleIcon />, variant: 'error' })}
              >
                {newToken.error
                  ? newToken.error
                  : 'Enter a name for the secret that stores the generated token'}
              </HelperTextItem>
            </HelperText>
          </FormHelperText>
        </SplitItem>
        <SplitItem>
          <Button
            variant="plain"
            aria-label="Remove secret"
            data-testid="remove-service-account-button"
            icon={<MinusCircleIcon />}
            isDisabled={isRemoveDisabled}
            onClick={() => {
              const newTokens = existingTokens.filter((item) => item.uuid !== newToken.uuid);
              setTokens?.(newTokens);
              if (newTokens.length === 0) {
                setTokens?.([]);
              }
            }}
          />
        </SplitItem>
      </Split>
    </FormGroup>
  );
};

// Component
export type TokenAuthenticationPermissions = {
  create: boolean;
  update: ReadonlySet<string>;
  delete: ReadonlySet<string>;
};

type TokenAuthenticationFieldProps = {
  tokens?: TokenAuthenticationFieldData;
  onChange?: TokenAuthenticationFieldHook['setData'];
  allowCreate?: boolean;
  permissions?: TokenAuthenticationPermissions;
  shouldAutoCheck: boolean;
  isExternalRouteVisible: boolean;
  externalRouteData?: boolean;
  disabledHelperText?: string;
};

export const TokenAuthenticationField: React.FC<TokenAuthenticationFieldProps> = ({
  tokens = [],
  onChange,
  allowCreate = false,
  permissions,
  shouldAutoCheck,
  isExternalRouteVisible,
  externalRouteData,
  disabledHelperText,
}) => {
  const isDisabled = !allowCreate;
  const canCreate = allowCreate && (permissions?.create ?? true);
  const canRemove = (token: TokenSchemaType) =>
    allowCreate && (!permissions || !token.k8sName || permissions.delete.has(token.k8sName));
  const canEdit = (token: TokenSchemaType) =>
    allowCreate && (!permissions || !token.k8sName || permissions.update.has(token.k8sName));
  const canToggle = tokens.length ? tokens.every(canRemove) : canCreate;
  const createNewToken = React.useCallback(() => {
    const displayName = 'default-name';
    const duplicated = tokens.filter((token) => token.displayName === displayName);
    const duplicatedError = duplicated.length > 0 ? 'Duplicates are invalid' : '';

    const newTokens = [
      ...tokens,
      {
        displayName,
        uuid: getUniqueId('ml'),
        error: duplicatedError,
      },
    ];

    onChange?.(newTokens);
  }, [tokens, onChange]);

  return (
    <Stack hasGutter id="auth-section">
      <StackItem>
        <Checkbox
          label={
            <>
              <div className="pf-v6-c-form__label-text">Require token authentication</div>
              {!(isDisabled && disabledHelperText) ? (
                <>
                  Requiring token authentication provides added security if you make your model
                  available to users outside of your cluster.
                </>
              ) : null}
            </>
          }
          id="alt-form-checkbox-auth"
          data-testid="token-authentication-checkbox"
          name="alt-form-checkbox-auth"
          isDisabled={!canToggle}
          isChecked={tokens.length > 0}
          onChange={(e, check) => {
            if (check && tokens.length === 0) {
              createNewToken();
            } else if (!check) {
              onChange?.([]);
            }
          }}
        />
        {isDisabled && disabledHelperText ? (
          <FormHelperText>
            <HelperText>
              <HelperTextItem>{disabledHelperText}</HelperTextItem>
            </HelperText>
          </FormHelperText>
        ) : null}
      </StackItem>
      {tokens.length > 0 && (
        <StackItem>
          <div style={{ marginLeft: 'var(--pf-t--global--spacer--lg)' }}>
            <Stack hasGutter>
              {!isDisabled && (
                <StackItem>
                  <Alert
                    variant="info"
                    isInline
                    title="The actual tokens will be created and displayed when the model server is configured."
                  />
                </StackItem>
              )}
              {tokens.map((token) => (
                <StackItem key={token.uuid}>
                  <TokenInput
                    newToken={token}
                    existingTokens={tokens}
                    setTokens={onChange}
                    isEditDisabled={!canEdit(token)}
                    isRemoveDisabled={!canRemove(token)}
                    preserveSecretName={!!permissions}
                  />
                </StackItem>
              ))}
              <StackItem>
                <Button
                  onClick={createNewToken}
                  isInline
                  iconPosition="left"
                  variant="link"
                  icon={<PlusCircleIcon />}
                  isDisabled={!canCreate}
                  data-testid="add-service-account-button"
                >
                  Add a secret
                </Button>
              </StackItem>
            </Stack>
          </div>
        </StackItem>
      )}
      {showAuthWarning({
        shouldAutoCheckTokens: shouldAutoCheck,
        isExternalRouteVisible,
        externalRouteData,
        tokenAuthData: tokens,
      }) &&
        !isDisabled && (
          <StackItem>
            <Alert
              id="no-auth-alert"
              data-testid="no-auth-alert"
              variant="warning"
              isInline
              title="Making models available by external routes without requiring authorization can lead to security vulnerabilities."
            />
          </StackItem>
        )}
    </Stack>
  );
};

export default TokenAuthenticationField;
