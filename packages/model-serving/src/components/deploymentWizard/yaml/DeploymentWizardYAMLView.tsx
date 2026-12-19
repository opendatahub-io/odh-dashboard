import React from 'react';
import { Language, CodeEditor } from '@patternfly/react-code-editor';
import {
  Stack,
  StackItem,
  Flex,
  FlexItem,
  Button,
  Bullseye,
  EmptyState,
  EmptyStateBody,
  Tooltip,
  Alert,
  AlertVariant,
} from '@patternfly/react-core';
import { CodeIcon } from '@patternfly/react-icons';
import { useThemeContext } from '@odh-dashboard/ui-core';
import { EnterYAMLEditModal } from './EnterYAMLEditModal';
import { getKindReferenceFromYaml, getKindReferenceKey, YamlParseResult } from './yamlUtils';
import {
  buildDeploymentWizardYamlSchemas,
  configureDeploymentWizardMonacoYaml,
  DEPLOYMENT_WIZARD_YAML_MODEL_URI,
} from './configureDeploymentWizardMonacoYaml';
import { ensureMonacoYamlEnvironment } from './ensureMonacoYamlEnvironment';
import { useKindSchema } from './useKindSchema';
import { useDeploymentWizardTracking } from '../DeploymentWizardTrackingContext';
import { ModelDeploymentWizardViewMode } from '../ModelDeploymentWizard';

// Configure this remote's Monaco loader + yaml worker before PF CodeEditor mounts.
ensureMonacoYamlEnvironment();

type DeploymentWizardYAMLViewProps = {
  code?: YamlParseResult;
  setCode: (code: YamlParseResult) => void;
  viewMode: ModelDeploymentWizardViewMode;
  switchToYamlEdit: () => void;
  canEnterYAMLEditMode: boolean;
  setLastUpdatedSource: React.Dispatch<React.SetStateAction<ModelDeploymentWizardViewMode>>;
  isAutoFallback?: boolean;
};

export const DeploymentWizardYAMLView: React.FC<DeploymentWizardYAMLViewProps> = ({
  code,
  setCode,
  viewMode,
  switchToYamlEdit,
  canEnterYAMLEditMode = true,
  setLastUpdatedSource,
  isAutoFallback,
}) => {
  const { theme } = useThemeContext();
  const { yamlUsage } = useDeploymentWizardTracking();

  const [isEnterYAMLEditModalOpen, setIsEnterYAMLEditModalOpen] = React.useState(false);
  const monacoYamlRef = React.useRef<ReturnType<typeof configureDeploymentWizardMonacoYaml> | null>(
    null,
  );
  const schemasRef = React.useRef<ReturnType<typeof buildDeploymentWizardYamlSchemas>>([]);
  const lastValidKindReferenceRef = React.useRef(getKindReferenceFromYaml(code?.yaml));

  const kindReference = React.useMemo(() => {
    const parsedKindReference = getKindReferenceFromYaml(code?.yaml);
    if (parsedKindReference) {
      lastValidKindReferenceRef.current = parsedKindReference;
    }
    return parsedKindReference ?? lastValidKindReferenceRef.current;
  }, [code?.yaml]);

  const schemaKindGroup = kindReference?.group ?? null;
  const schemaKindVersion = kindReference?.version ?? null;
  const schemaKind = kindReference?.kind ?? null;
  const schemaKindReference = React.useMemo(
    () =>
      schemaKindGroup !== null && schemaKindVersion && schemaKind
        ? {
            group: schemaKindGroup,
            version: schemaKindVersion,
            kind: schemaKind,
          }
        : null,
    [schemaKind, schemaKindGroup, schemaKindVersion],
  );
  const schemaKindReferenceKey = getKindReferenceKey(kindReference);

  const lastValidSchemaRef = React.useRef<{
    key: string | null;
    schema: ReturnType<typeof useKindSchema>['schema'];
  }>({ key: null, schema: null });

  const { schema, isLoaded } = useKindSchema(schemaKindReference, schemaKindReferenceKey);

  React.useEffect(() => {
    if (schema) {
      lastValidSchemaRef.current = {
        key: schemaKindReferenceKey,
        schema,
      };
    }
  }, [schema, schemaKindReferenceKey]);

  const fallbackSchema =
    lastValidSchemaRef.current.key === schemaKindReferenceKey
      ? lastValidSchemaRef.current.schema
      : null;

  const schemas = React.useMemo(
    () => buildDeploymentWizardYamlSchemas(schema ?? fallbackSchema),
    [fallbackSchema, schema],
  );

  schemasRef.current = schemas;

  const handleBeforeMount = React.useCallback(
    (monacoInstance: Parameters<typeof configureDeploymentWizardMonacoYaml>[0]) => {
      // Select the bundled editor before PatternFly finishes mounting. The configure
      // call below publishes this beforeMount instance on window.monaco afterwards.
      ensureMonacoYamlEnvironment();
      monacoYamlRef.current?.dispose();
      monacoYamlRef.current = configureDeploymentWizardMonacoYaml(monacoInstance, {
        schemas: schemasRef.current,
      });
    },
    [],
  );

  React.useEffect(() => {
    if (!isLoaded || !monacoYamlRef.current) {
      return;
    }

    monacoYamlRef.current.update({ schemas });
  }, [isLoaded, schemas]);

  React.useEffect(
    () => () => {
      monacoYamlRef.current?.dispose();
      monacoYamlRef.current = null;
    },
    [],
  );

  const isYamlEditMode = viewMode === 'yaml-edit';

  return (
    <Stack hasGutter style={{ height: '100%' }}>
      {isAutoFallback && (
        <StackItem>
          <Alert
            variant={AlertVariant.info}
            isInline
            title="YAML edit mode"
            data-testid="yaml-fallback-alert"
          >
            <p>
              This deployment contains custom configuration that cannot be displayed in the form.
              You can edit it directly in YAML below.
            </p>
          </Alert>
        </StackItem>
      )}
      {viewMode === 'yaml-preview' && !isAutoFallback && (
        <StackItem>
          <Flex justifyContent={{ default: 'justifyContentFlexEnd' }}>
            <FlexItem>
              {canEnterYAMLEditMode ? (
                <Button
                  variant="primary"
                  data-testid="manual-edit-mode-button"
                  onClick={() => setIsEnterYAMLEditModalOpen(true)}
                >
                  Enter Manual Edit Mode
                </Button>
              ) : (
                <Tooltip content="Edit is not supported.">
                  <Button variant="primary" data-testid="manual-edit-mode-button" isAriaDisabled>
                    Enter Manual Edit Mode
                  </Button>
                </Tooltip>
              )}
            </FlexItem>
          </Flex>
        </StackItem>
      )}
      <StackItem isFilled data-testid="yaml-editor">
        <CodeEditor
          // Remount when entering edit so monaco-yaml beforeMount runs after preview.
          key={isYamlEditMode ? 'yaml-edit' : 'yaml-preview'}
          emptyState={
            viewMode === 'yaml-preview' ? (
              <Bullseye>
                <EmptyState
                  icon={CodeIcon}
                  headingLevel="h4"
                  titleText="Auto-generated YAML unavailable"
                  data-testid="yaml-editor-empty-state"
                >
                  <EmptyStateBody>
                    YAML generation is currently supported only for LLM inference service deployment
                    methods. Select an LLM inference service to generate a preview, or manually
                    enter your YAML configuration.
                  </EmptyStateBody>
                </EmptyState>
              </Bullseye>
            ) : undefined
          }
          code={code?.yaml}
          onCodeChange={(value) => {
            yamlUsage.mark('yamlEdited');
            setCode({ yaml: value });
            setLastUpdatedSource('yaml-edit');
          }}
          language={Language.yaml}
          isDarkTheme={theme === 'dark'}
          isLanguageLabelVisible
          isFullHeight
          isReadOnly={viewMode === 'yaml-preview'}
          isCopyEnabled
          isDownloadEnabled
          isUploadEnabled={isYamlEditMode}
          editorProps={
            isYamlEditMode
              ? {
                  beforeMount: handleBeforeMount,
                  path: DEPLOYMENT_WIZARD_YAML_MODEL_URI,
                }
              : undefined
          }
          onEditorDidMount={(editor) => {
            editor.focus();
          }}
        />
      </StackItem>
      {isEnterYAMLEditModalOpen && (
        <EnterYAMLEditModal
          onClose={() => setIsEnterYAMLEditModalOpen(false)}
          onConfirm={() => {
            setIsEnterYAMLEditModalOpen(false);
            switchToYamlEdit();
          }}
        />
      )}
    </Stack>
  );
};
