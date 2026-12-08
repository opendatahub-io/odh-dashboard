import React from 'react';
import {
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  TextInput,
} from '@patternfly/react-core';
import PasswordInput from '@odh-dashboard/internal/components/PasswordInput';
import DashboardModalFooter from '@odh-dashboard/ui-core/components/DashboardModalFooter';
import K8sNameDescriptionField, {
  useK8sNameDescriptionFieldData,
} from '@odh-dashboard/ui-core/components/K8sNameDescriptionField';
import { isK8sNameDescriptionDataValid } from '@odh-dashboard/k8s-core';
import type { SecretKind } from '@odh-dashboard/k8s-core';
import { useCreateSecretMutation } from '@odh-dashboard/autox-core/ui/hooks';

type Props = {
  namespace: string;
  onClose: () => void;
  onSubmit: (secretName: string) => void | Promise<void>;
};

const getValidOrigin = (url: string): string | undefined => {
  try {
    const parsed = new URL(url.trim());
    // New manual connections store the MaaS gateway origin. The `/maas-api`
    // management path belongs to control-plane URLs and must not be persisted
    // in the workload Secret created by this dialog.
    if (
      (parsed.pathname !== '' && parsed.pathname !== '/') ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return undefined;
    }
    if (parsed.protocol === 'https:') {
      return parsed.origin;
    }
    if (
      parsed.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    ) {
      return parsed.origin;
    }
    return undefined;
  } catch {
    return undefined;
  }
};

const MaaSConnectionModal: React.FC<Props> = ({ namespace, onClose, onSubmit }) => {
  const { data: nameDescData, onDataChange: setNameDescData } = useK8sNameDescriptionFieldData();
  const [baseUrl, setBaseUrl] = React.useState('');
  const [apiKey, setApiKey] = React.useState('');
  const [submitError, setSubmitError] = React.useState<Error>();
  const [isSaving, setIsSaving] = React.useState(false);
  const [baseUrlTouched, setBaseUrlTouched] = React.useState(false);
  const createdSecretRef = React.useRef<SecretKind>();
  const [hasCreatedSecret, setHasCreatedSecret] = React.useState(false);
  const createSecretMutation = useCreateSecretMutation();

  const validBaseUrl = React.useMemo(() => getValidOrigin(baseUrl), [baseUrl]);
  const baseUrlValid = validBaseUrl !== undefined;
  const showBaseUrlError = baseUrlTouched && baseUrl.trim() !== '' && !baseUrlValid;
  const isFormValid =
    isK8sNameDescriptionDataValid(nameDescData) && baseUrlValid && apiKey.trim() !== '';

  const handleSubmit = async () => {
    setIsSaving(true);
    setSubmitError(undefined);

    const k8sName = nameDescData.k8sName.value;

    const secret: SecretKind = {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: {
        name: k8sName,
        namespace,
        annotations: {
          'openshift.io/display-name': nameDescData.name.trim(),
        },
      },
      stringData: {
        MAAS_BASE_URL: validBaseUrl ?? '',
        MAAS_API_KEY: apiKey.trim(),
      },
    };

    try {
      if (!createdSecretRef.current) {
        await createSecretMutation.mutateAsync(secret);
        createdSecretRef.current = secret;
        setHasCreatedSecret(true);
      }

      await onSubmit(createdSecretRef.current.metadata.name);
      onClose();
    } catch (e) {
      setSubmitError(
        createdSecretRef.current
          ? new Error('The connection was added, but AutoRAG could not select it. Retry selection.')
          : e instanceof Error
            ? e
            : new Error(String(e)),
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={isSaving ? undefined : onClose} variant="medium">
      <ModalHeader
        title="Add a MaaS connection"
        description="Connect to a Model-as-a-Service endpoint. Models available through this connection will appear in the model list."
      />
      <ModalBody>
        <Form>
          <K8sNameDescriptionField
            dataTestId="maas-connection"
            data={nameDescData}
            onDataChange={isSaving || hasCreatedSecret ? undefined : setNameDescData}
            nameLabel="Connection name"
            nameHelperText="Use a name you will recognize when selecting model access."
            hideDescription
          />
          <FormGroup fieldId="maas-connection-base-url" label="Endpoint URL" isRequired>
            <TextInput
              id="maas-connection-base-url"
              data-testid="maas-connection-base-url"
              value={baseUrl}
              onChange={(_e, val) => setBaseUrl(val)}
              onBlur={() => {
                setBaseUrlTouched(true);
                setBaseUrl((prev) => prev.trim());
              }}
              maxLength={2048}
              validated={showBaseUrlError ? 'error' : 'default'}
              isDisabled={isSaving || hasCreatedSecret}
              isRequired
            />
            <FormHelperText>
              <HelperText>
                <HelperTextItem variant={showBaseUrlError ? 'error' : 'default'}>
                  {showBaseUrlError
                    ? 'Enter the MaaS gateway origin without /maas-api, or an HTTP origin for localhost.'
                    : 'Enter the MaaS gateway origin without /maas-api. HTTP is supported only for local development.'}
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
          <FormGroup fieldId="maas-connection-api-key" label="API key" isRequired>
            <PasswordInput
              id="maas-connection-api-key"
              data-testid="maas-connection-api-key"
              value={apiKey}
              onChange={(_e, val) => setApiKey(val)}
              isDisabled={isSaving || hasCreatedSecret}
              ariaLabelShow="Show API key"
              ariaLabelHide="Hide API key"
            />
            <FormHelperText>
              <HelperText>
                <HelperTextItem>API key used to access this endpoint.</HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
        </Form>
      </ModalBody>
      <ModalFooter>
        <DashboardModalFooter
          submitLabel={hasCreatedSecret ? 'Retry selection' : 'Add connection'}
          onCancel={onClose}
          onSubmit={handleSubmit}
          error={submitError}
          isSubmitDisabled={hasCreatedSecret ? isSaving : !isFormValid || isSaving}
          isCancelDisabled={isSaving}
          isSubmitLoading={isSaving}
          alertTitle={hasCreatedSecret ? 'Couldn’t select connection' : 'Couldn’t add connection'}
        />
      </ModalFooter>
    </Modal>
  );
};

export default MaaSConnectionModal;
