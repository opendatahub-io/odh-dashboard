import React from 'react';
import {
  Alert,
  Bullseye,
  Button,
  CodeBlock,
  CodeBlockCode,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  DrawerActions,
  DrawerCloseButton,
  DrawerHead,
  DrawerPanelBody,
  DrawerPanelContent,
  Label,
  Spinner,
  Title,
} from '@patternfly/react-core';
import { LinkIcon, PencilAltIcon, TrashIcon } from '@patternfly/react-icons';
import { useGuardrailConfiguration } from '~/app/hooks/useGuardrails';
import { getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { GuardrailConfiguration } from '~/app/types';

type ConfigurationDrawerPanelProps = {
  namespace: string;
  configuration: GuardrailConfiguration | null;
  onClose: () => void;
  onEdit: (configuration: GuardrailConfiguration) => void;
  onDelete: (configuration: GuardrailConfiguration) => void;
  onAttach: (configuration: GuardrailConfiguration) => void;
};

const ConfigurationDrawerPanel: React.FC<ConfigurationDrawerPanelProps> = ({
  namespace,
  configuration,
  onClose,
  onEdit,
  onDelete,
  onAttach,
}) => {
  const [detail, detailLoaded, detailError] = useGuardrailConfiguration(
    namespace,
    configuration?.name ?? null,
  );

  return (
    <DrawerPanelContent
      widths={{ default: 'width_50' }}
      isResizable
      data-testid="guardrails-configuration-drawer"
    >
      <DrawerHead>
        <DrawerActions>
          <Button
            variant="plain"
            aria-label={`Attach ${configuration?.name} to a server`}
            icon={<LinkIcon />}
            onClick={() => configuration && onAttach(configuration)}
            data-testid={`guardrails-configuration-attach-${configuration?.name}`}
          />
          <Button
            variant="plain"
            aria-label={`Edit ${configuration?.name}`}
            icon={<PencilAltIcon />}
            onClick={() => configuration && onEdit(configuration)}
            data-testid={`guardrails-configuration-edit-${configuration?.name}`}
          />
          <Button
            variant="plain"
            aria-label={`Delete ${configuration?.name}`}
            icon={<TrashIcon />}
            onClick={() => configuration && onDelete(configuration)}
            data-testid={`guardrails-configuration-delete-${configuration?.name}`}
          />
          <DrawerCloseButton
            onClick={onClose}
            data-testid="guardrails-configuration-drawer-close"
          />
        </DrawerActions>
        {configuration && (
          <Title headingLevel="h2" size="lg">
            {configuration.name}
          </Title>
        )}
      </DrawerHead>
      <DrawerPanelBody>
        {detailError && (
          <Alert variant="danger" title="Failed to load configuration contents" isInline>
            {detailError.message}
          </Alert>
        )}
        {configuration && (!detail || !detailLoaded) && !detailError && (
          <Bullseye>
            <Spinner />
          </Bullseye>
        )}
        {configuration && detail && detailLoaded && (
          <>
            <DescriptionList isHorizontal columnModifier={{ default: '1Col' }}>
              <DescriptionListGroup>
                <DescriptionListTerm>Namespace</DescriptionListTerm>
                <DescriptionListDescription data-testid="guardrails-configuration-detail-namespace">
                  {detail.namespace}
                </DescriptionListDescription>
              </DescriptionListGroup>
              {detail.templateName && (
                <DescriptionListGroup>
                  <DescriptionListTerm>Template origin</DescriptionListTerm>
                  <DescriptionListDescription>
                    {getTemplateDisplayName(detail.templateName)}
                    {detail.templateNamespace ? ` (${detail.templateNamespace})` : ''}
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {detail.attachedServers && detail.attachedServers.length > 0 && (
                <DescriptionListGroup>
                  <DescriptionListTerm>Attached to servers</DescriptionListTerm>
                  <DescriptionListDescription>
                    {detail.attachedServers.map((server) => (
                      <Label key={server} color="teal" className="pf-v6-u-mr-xs">
                        {server}
                      </Label>
                    ))}
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
            </DescriptionList>

            {detail.attachedServers && detail.attachedServers.length > 0 && (
              <Alert
                variant="info"
                isInline
                title="Attached configuration"
                className="pf-v6-u-mt-md"
              >
                This configuration is referenced by one or more servers. Deleting it requires
                removing it from those servers first.
              </Alert>
            )}

            {detail.files
              .filter((file) => file.key === 'config.yaml')
              .map((file) => (
                <div key={file.key} className="pf-v6-u-mt-lg">
                  <Title headingLevel="h4" size="md" className="pf-v6-u-mb-xs">
                    {file.key}
                  </Title>
                  <CodeBlock>
                    <CodeBlockCode>{file.content}</CodeBlockCode>
                  </CodeBlock>
                </div>
              ))}
            {detail.files.length > 0 &&
              !detail.files.some((file) => file.key === 'config.yaml') && (
                <Alert variant="info" isInline title="No config.yaml" className="pf-v6-u-mt-lg">
                  This configuration does not include a config.yaml file.
                </Alert>
              )}
          </>
        )}
      </DrawerPanelBody>
    </DrawerPanelContent>
  );
};

export default ConfigurationDrawerPanel;
