import { useTrackEvent } from '@odh-dashboard/analytics/react';
import * as React from 'react';
import {
  Form,
  FormGroup,
  Switch,
  AlertGroup,
  Radio,
  Popover,
  Button,
  Content,
  Spinner,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  Select,
  SelectOption,
  SelectList,
  MenuToggle,
} from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { Link } from 'react-router-dom';
import { ChatbotSourceUploadPanel } from '~/app/Chatbot/sourceUpload/ChatbotSourceUploadPanel';
import { UseSourceManagementReturn } from '~/app/Chatbot/hooks/useSourceManagement';
import { UseFileManagementReturn } from '~/app/Chatbot/hooks/useFileManagement';
import TabContentWrapper from '~/app/Chatbot/components/settingsPanelTabs/TabContentWrapper';
import UploadedFilesList from '~/app/Chatbot/components/UploadedFilesList';
import {
  useChatbotConfigStore,
  selectRagEnabled,
  selectKnowledgeMode,
  selectSelectedVectorStoreId,
  selectConfigIds,
  DEFAULT_CONFIG_ID,
} from '~/app/Chatbot/store';
import { GenAiContext } from '~/app/context/GenAiContext';
import { genAiAiAssetsRoute } from '~/app/utilities/routes';
import useAiAssetVectorStoresEnabled from '~/app/hooks/useAiAssetVectorStoresEnabled';
import useFetchVectorStores from '~/app/hooks/useFetchVectorStores';

interface KnowledgeTabContentProps {
  configId?: string;
  onNavigateToPrompt?: () => void;
  sourceManagement: UseSourceManagementReturn;
  fileManagement: UseFileManagementReturn;
  alerts: {
    uploadSuccessAlert: React.ReactElement | undefined;
    deleteSuccessAlert: React.ReactElement | undefined;
    errorAlert: React.ReactElement | undefined;
  };
}

const KnowledgeTabContent: React.FunctionComponent<KnowledgeTabContentProps> = ({
  configId = DEFAULT_CONFIG_ID,
  onNavigateToPrompt,
  sourceManagement,
  fileManagement,
  alerts,
}) => {
  const trackEvent = useTrackEvent();
  const { namespace } = React.useContext(GenAiContext);

  // Per-pane state from Zustand store
  const isRagEnabled = useChatbotConfigStore(selectRagEnabled(configId));
  const knowledgeMode = useChatbotConfigStore(selectKnowledgeMode(configId));
  const selectedVectorStoreId = useChatbotConfigStore(selectSelectedVectorStoreId(configId));
  const updateRagEnabled = useChatbotConfigStore((state) => state.updateRagEnabled);
  const updateKnowledgeMode = useChatbotConfigStore((state) => state.updateKnowledgeMode);
  const updateSelectedVectorStoreId = useChatbotConfigStore(
    (state) => state.updateSelectedVectorStoreId,
  );

  const configIds = useChatbotConfigStore(selectConfigIds);
  const compareMode = configIds.length > 1;

  const isExternalVectorStoresEnabled = useAiAssetVectorStoresEnabled();

  const [allVectorStores, vectorStoresLoaded] = useFetchVectorStores();
  const externalVectorStores = React.useMemo(
    () => allVectorStores.filter((vs) => vs.metadata.created_by !== 'auto-provisioning'),
    [allVectorStores],
  );

  const [isSelectOpen, setIsSelectOpen] = React.useState(false);
  const shouldNavigateToPromptRef = React.useRef(false);

  // Auto-enable RAG when a file is successfully uploaded via inline mode.
  // External vector store selection enables RAG directly in the onSelect handler below.
  const { autoEnableRag, setAutoEnableRag } = sourceManagement;
  React.useEffect(() => {
    if (autoEnableRag) {
      updateRagEnabled(configId, true);
      setAutoEnableRag(false);
    }
  }, [autoEnableRag, setAutoEnableRag, updateRagEnabled, configId]);

  const selectedExternalStore = React.useMemo(
    () => externalVectorStores.find((store) => store.id === selectedVectorStoreId),
    [selectedVectorStoreId, externalVectorStores],
  );
  const hasUsableDocuments =
    knowledgeMode === 'external'
      ? vectorStoresLoaded && (selectedExternalStore?.file_counts.completed ?? 0) > 0
      : fileManagement.files.length > 0;

  const clearPendingPromptNavigation = () => {
    shouldNavigateToPromptRef.current = false;
  };

  const troubleshooting = isRagEnabled && hasUsableDocuments && (
    <Popover
      position="bottom-start"
      aria-label="RAG troubleshooting"
      closeBtnAriaLabel="Close troubleshooting"
      maxWidth="28rem"
      onMount={clearPendingPromptNavigation}
      onShow={clearPendingPromptNavigation}
      onHidden={() => {
        if (shouldNavigateToPromptRef.current) {
          clearPendingPromptNavigation();
          onNavigateToPrompt?.();
        }
      }}
      bodyContent={(hide) => (
        <div>
          <Content component="p" className="pf-v6-u-mb-0">
            If RAG is enabled but the model is not using retrieved knowledge, add a clear rule in
            your system prompt. For example, “Use the file_search tool to retrieve relevant
            information from the uploaded files before answering.”
          </Content>
          <div className="pf-v6-u-mt-sm">
            <Button
              variant="link"
              className="pf-v6-u-pl-xs"
              onClick={() => {
                shouldNavigateToPromptRef.current = true;
                hide();
              }}
              data-testid="go-to-prompt-tab"
            >
              <span
                style={{
                  display: 'inline-block',
                  borderBottom: '1px dotted var(--pf-t--global--text--color--subtle)',
                }}
              >
                Go to <strong>Prompt</strong> tab
              </span>
            </Button>
          </div>
        </div>
      )}
    >
      <Button variant="link" data-testid="rag-troubleshooting-button">
        Troubleshooting
      </Button>
    </Popover>
  );

  // --- Upload fields (shared between flag-off and flag-on upload mode) ---
  const uploadFields = (
    <>
      <FormGroup fieldId="sources">
        <ChatbotSourceUploadPanel
          successAlert={alerts.uploadSuccessAlert}
          errorAlert={alerts.errorAlert}
          handleSourceDrop={sourceManagement.handleSourceDrop}
          filesWithSettings={sourceManagement.filesWithSettings}
          uploadedFilesCount={fileManagement.files.length}
          maxFilesAllowed={10}
          isFilesLoading={fileManagement.isLoading}
          isDisabled={false}
        />
      </FormGroup>
      <FormGroup fieldId="uploaded-files" className="pf-v6-u-mt-md">
        <AlertGroup hasAnimations isToast isLiveRegion>
          {alerts.deleteSuccessAlert}
        </AlertGroup>
        <UploadedFilesList
          files={fileManagement.files}
          isLoading={fileManagement.isLoading}
          isDeleting={fileManagement.isDeleting}
          error={fileManagement.error}
          onDeleteFile={fileManagement.deleteFileById}
          isDisabled={false}
        />
      </FormGroup>
    </>
  );

  // --- Feature flag OFF: existing UI ---
  if (!isExternalVectorStoresEnabled) {
    const headerActions = (
      <Switch
        id="rag-toggle-switch"
        isChecked={isRagEnabled}
        data-testid="rag-toggle-switch"
        isDisabled={false}
        onChange={(_, checked) => {
          updateRagEnabled(configId, checked);
          trackEvent('Playground RAG Toggle Selected', {
            isRag: checked,
            knowledgeSource: 'upload',
            compareMode,
            configID: configId,
          });
        }}
        aria-label="Toggle RAG mode"
      />
    );

    return (
      <TabContentWrapper title="RAG" headerActions={headerActions} titleTestId="rag-section-title">
        {troubleshooting}
        <Form>{uploadFields}</Form>
      </TabContentWrapper>
    );
  }

  // --- External vector store content ---
  let externalContent: React.ReactNode;
  if (!vectorStoresLoaded) {
    externalContent = (
      <Spinner
        size="md"
        aria-label="Loading vector stores"
        data-testid="vector-stores-loading-spinner"
      />
    );
  } else if (externalVectorStores.length === 0) {
    externalContent = (
      <EmptyState
        headingLevel="h4"
        titleText="No collections configured"
        data-testid="no-vector-stores-empty-state"
      >
        <EmptyStateBody>
          To use a vector store, go to AI asset endpoints and add a collection to the playground.
        </EmptyStateBody>
        <EmptyStateFooter>
          <Button
            variant="link"
            component={(props) => <Link {...props} to={genAiAiAssetsRoute(namespace?.name)} />}
            data-testid="go-to-ai-asset-endpoints-link"
          >
            Go to AI asset endpoints
          </Button>
        </EmptyStateFooter>
      </EmptyState>
    );
  } else {
    externalContent = (
      <Select
        id="external-vector-store-select"
        isOpen={isSelectOpen}
        selected={selectedVectorStoreId ?? undefined}
        onSelect={(_, value) => {
          const selectedVSId = String(value);
          const selectedStore = externalVectorStores.find((s) => s.id === selectedVSId);
          updateSelectedVectorStoreId(configId, selectedVSId);
          updateRagEnabled(configId, true);
          setIsSelectOpen(false);
          if (selectedStore) {
            trackEvent('Playground Collection Dropdown Selected', {
              collectionName: selectedStore.name,
              collectionId: selectedVSId,
              compareMode,
              configID: configId,
            });
          }
        }}
        onOpenChange={(open) => setIsSelectOpen(open)}
        toggle={(ref) => (
          <MenuToggle
            ref={ref}
            onClick={() => setIsSelectOpen(!isSelectOpen)}
            isExpanded={isSelectOpen}
            isFullWidth
            isDisabled={false}
            data-testid="external-vector-store-toggle"
          >
            {selectedExternalStore?.name ?? 'Select a vector store'}
          </MenuToggle>
        )}
        aria-label="Select a vector store"
        data-testid="external-vector-store-select"
      >
        <SelectList>
          {externalVectorStores.map((store) => (
            <SelectOption
              key={store.id}
              value={store.id}
              description={store.metadata.description}
              data-testid={`vector-store-option-${store.id}`}
            >
              {store.name}
            </SelectOption>
          ))}
        </SelectList>
      </Select>
    );
  }

  // --- Feature flag ON: radio mode selector ---
  const uploadLabel = (
    <span style={{ whiteSpace: 'nowrap' }}>
      Use uploaded documents{' '}
      <Popover
        bodyContent="Upload and use your own files as grounding knowledge. Files are chunked, embedded, and stored in a playground-local database."
        aria-label="Use uploaded documents info"
      >
        <Button
          variant="plain"
          aria-label="More info for Use uploaded documents"
          style={{ padding: 0, verticalAlign: 'middle' }}
        >
          <OutlinedQuestionCircleIcon />
        </Button>
      </Popover>
    </span>
  );

  const externalLabel = (
    <span style={{ whiteSpace: 'nowrap' }}>
      Use an existing vector store{' '}
      <Popover
        bodyContent="Connect to a registered external vector store collection to provide the model with custom knowledge and context."
        aria-label="Use an existing vector store info"
      >
        <Button
          variant="plain"
          aria-label="More info for Use an existing vector store"
          style={{ padding: 0, verticalAlign: 'middle' }}
        >
          <OutlinedQuestionCircleIcon />
        </Button>
      </Popover>
    </span>
  );

  const headerActions = (
    <Switch
      id="rag-toggle-switch"
      isChecked={isRagEnabled}
      data-testid="rag-toggle-switch"
      isDisabled={false}
      onChange={(_, checked) => {
        updateRagEnabled(configId, checked);
        trackEvent('Playground RAG Toggle Selected', {
          isRag: checked,
          knowledgeSource: knowledgeMode === 'inline' ? 'upload' : 'vectorstore',
          compareMode,
          configID: configId,
        });
      }}
      aria-label="Toggle RAG mode"
    />
  );

  return (
    <TabContentWrapper
      title="RAG"
      headerActions={headerActions}
      titleTestId="knowledge-section-title"
    >
      {troubleshooting}
      <Form>
        <FormGroup fieldId="knowledge-mode" role="radiogroup" aria-label="RAG source">
          <Radio
            id="knowledge-mode-upload"
            name="knowledge-mode"
            label={uploadLabel}
            isChecked={knowledgeMode === 'inline'}
            isDisabled={false}
            onChange={() => {
              updateKnowledgeMode(configId, 'inline');
              trackEvent('Playground Knowledge Source Switched', {
                selectedSource: 'upload',
                previousSource: 'vectorstore',
                compareMode,
                configID: configId,
              });
            }}
            data-testid="knowledge-mode-upload-radio"
          />
          <Radio
            id="knowledge-mode-external"
            name="knowledge-mode"
            label={externalLabel}
            isChecked={knowledgeMode === 'external'}
            isDisabled={false}
            onChange={() => {
              updateSelectedVectorStoreId(configId, null);
              updateKnowledgeMode(configId, 'external');
              trackEvent('Playground Knowledge Source Switched', {
                selectedSource: 'vectorstore',
                previousSource: 'upload',
                compareMode,
                configID: configId,
              });
            }}
            data-testid="knowledge-mode-external-radio"
          />
        </FormGroup>
        {knowledgeMode === 'inline' ? (
          uploadFields
        ) : (
          <FormGroup fieldId="knowledge-external-store">{externalContent}</FormGroup>
        )}
      </Form>
    </TabContentWrapper>
  );
};

export default KnowledgeTabContent;
