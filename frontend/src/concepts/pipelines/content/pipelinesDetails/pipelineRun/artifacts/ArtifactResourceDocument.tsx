import React from 'react';
import {
  Bullseye,
  Button,
  EmptyState,
  EmptyStateVariant,
  Flex,
  FlexItem,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports -- ContentModal adds a constrained body height that causes double scrollbars with the iframe/markdown scroll containers
  Modal,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  ModalBody,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  ModalHeader,
  Spinner,
  Stack,
  StackItem,
  Title,
  Tooltip,
} from '@patternfly/react-core';
import { ExpandIcon } from '@patternfly/react-icons';
import { ArtifactKF, ArtifactType, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import MarkdownComponent from '#~/components/markdown/MarkdownComponent';
import { readBoundedText } from './utils';
import './ArtifactVisualization.scss';

type ArtifactResourceDocumentProps = {
  artifact: ArtifactKF;
  schemaTitle?: string;
};

const isMarkdown = (artifact: ArtifactKF, schemaTitle?: string): boolean =>
  artifact.type === PipelineArtifactTypeKF.MARKDOWN || schemaTitle === ArtifactType.MARKDOWN;

const httpUri = (uri?: string): string | undefined =>
  uri && (uri.startsWith('https://') || uri.startsWith('http://')) ? uri : undefined;

export const ArtifactResourceDocument: React.FC<ArtifactResourceDocumentProps> = ({
  artifact,
  schemaTitle,
}) => {
  const { api } = usePipelinesAPI();
  const apiRef = React.useRef(api);
  apiRef.current = api;
  const [renderUrl, setRenderUrl] = React.useState<string>();
  const [markdownContent, setMarkdownContent] = React.useState<string>();
  const [loading, setLoading] = React.useState(true);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const markdown = isMarkdown(artifact, schemaTitle);

  React.useEffect(() => {
    const abortController = new AbortController();
    const { signal } = abortController;
    const pipelinesApi = apiRef.current;

    const load = async () => {
      setLoading(true);
      setRenderUrl(undefined);
      setMarkdownContent(undefined);

      const storageUrl = async (view: 'DOWNLOAD' | 'RENDER'): Promise<string | undefined> => {
        try {
          const storage = await pipelinesApi.getArtifact({}, artifact.artifact_id, view);
          return httpUri(view === 'DOWNLOAD' ? storage.download_url : storage.render_url);
        } catch {
          return undefined;
        }
      };

      let content: string | undefined;
      if (markdown) {
        const downloadUrl = (await storageUrl('DOWNLOAD')) ?? httpUri(artifact.uri);
        if (downloadUrl && !signal.aborted) {
          try {
            const response = await fetch(downloadUrl, { signal });
            if (response.ok) {
              content = await readBoundedText(response);
            }
          } catch {
            content = undefined;
          }
        }
      }

      const previewUrl = content
        ? undefined
        : (await storageUrl('RENDER')) ?? (await storageUrl('DOWNLOAD')) ?? httpUri(artifact.uri);
      if (abortController.signal.aborted) {
        return;
      }
      if (content) {
        setMarkdownContent(content);
      } else {
        setRenderUrl(previewUrl);
      }
      setLoading(false);
    };

    load();

    return () => {
      abortController.abort();
    };
    // api identity changes between renders; the ref keeps the latest client without refetching.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifact.artifact_id, artifact.uri, markdown]);

  if (loading) {
    return (
      <Bullseye className="pf-v6-u-pt-lg">
        <Spinner />
      </Bullseye>
    );
  }

  if (!markdownContent && !renderUrl) {
    return (
      <EmptyState
        headingLevel="h4"
        titleText="Preview is not available for this artifact."
        variant={EmptyStateVariant.xs}
      />
    );
  }

  const visualizationContent = markdownContent ? (
    <MarkdownComponent data={markdownContent} dataTestId="artifact-visualization" />
  ) : (
    <iframe
      className="odh-artifact-visualization__iframe pf-v6-u-w-100"
      sandbox="allow-scripts"
      src={renderUrl}
      data-testid="artifact-visualization"
      title="Artifact details"
    />
  );

  const fullscreenContent = markdownContent ? (
    <div className="odh-artifact-visualization__markdown--fullscreen">
      <MarkdownComponent data={markdownContent} dataTestId="artifact-visualization-fullscreen" />
    </div>
  ) : (
    <iframe
      className="odh-artifact-visualization__iframe--fullscreen pf-v6-u-w-100"
      sandbox="allow-scripts"
      src={renderUrl}
      data-testid="artifact-visualization-fullscreen"
      title="Artifact details"
    />
  );

  return (
    <Stack className="pf-v6-u-pt-lg pf-v6-u-pb-lg" hasGutter>
      <StackItem>
        <Flex
          justifyContent={{ default: 'justifyContentSpaceBetween' }}
          alignItems={{ default: 'alignItemsCenter' }}
        >
          <FlexItem>
            <Title headingLevel="h3">Artifact details</Title>
          </FlexItem>
          <FlexItem>
            <Tooltip content="Expand">
              <Button
                variant="plain"
                aria-label="Expand visualization"
                onClick={() => setIsFullscreen(true)}
                data-testid="artifact-visualization-expand"
                icon={<ExpandIcon />}
              />
            </Tooltip>
          </FlexItem>
        </Flex>
      </StackItem>
      <StackItem>{visualizationContent}</StackItem>
      {isFullscreen && (
        <Modal
          isOpen
          onClose={() => setIsFullscreen(false)}
          variant="large"
          aria-label="Artifact visualization expanded"
        >
          <ModalHeader title="Artifact visualization" />
          <ModalBody>{fullscreenContent}</ModalBody>
        </Modal>
      )}
    </Stack>
  );
};
