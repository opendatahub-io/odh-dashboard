import React from 'react';
import { Button, Flex, FlexItem, Truncate } from '@patternfly/react-core';
import { DownloadIcon, ExternalLinkAltIcon } from '@patternfly/react-icons';
import { ArtifactKF, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { triggerFileDownload } from '#~/utilities/string';
import useNotification from '#~/utilities/useNotification';

type ArtifactResourceUriProps = {
  artifact: ArtifactKF;
};

const DOWNLOAD_ONLY_TYPES = new Set<PipelineArtifactTypeKF>([
  PipelineArtifactTypeKF.ARTIFACT,
  PipelineArtifactTypeKF.MODEL,
  PipelineArtifactTypeKF.TYPE_UNSPECIFIED,
]);

const storageUrl = async (
  load: (view: 'DOWNLOAD' | 'RENDER') => Promise<string | undefined>,
  view: 'DOWNLOAD' | 'RENDER',
): Promise<string | undefined> => {
  try {
    return await load(view);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    throw new Error(`Error fetching storage url ${message}`);
  }
};

export const ArtifactResourceUri: React.FC<ArtifactResourceUriProps> = ({ artifact }) => {
  const { api } = usePipelinesAPI();
  const notification = useNotification();
  const [loading, setLoading] = React.useState(false);
  const downloadOnly = DOWNLOAD_ONLY_TYPES.has(artifact.type);
  const { uri } = artifact;

  if (!uri) {
    return <>-</>;
  }

  const loadUrl = (view: 'DOWNLOAD' | 'RENDER') =>
    api
      .getArtifact({}, artifact.artifact_id, view)
      .then((storage) => (view === 'DOWNLOAD' ? storage.download_url : storage.render_url));

  const openStorage = (view: 'DOWNLOAD' | 'RENDER') => {
    storageUrl(loadUrl, view)
      .then((url) => {
        if (!url) {
          notification.error(
            'Failed to get the storage URL',
            'Preview is not available for this artifact.',
          );
          return;
        }
        if (view === 'DOWNLOAD') {
          triggerFileDownload('', url);
          return;
        }
        window.open(url, '_blank');
      })
      .catch((error) => {
        notification.error('Failed to get the storage URL', error);
      })
      .finally(() => {
        setLoading(false);
      });
  };

  return (
    <Flex
      alignItems={{ default: 'alignItemsCenter' }}
      flexWrap={{ default: 'nowrap' }}
      spaceItems={{ default: 'spaceItemsSm' }}
    >
      <FlexItem>
        <Button
          isLoading={loading}
          variant="link"
          isInline
          icon={downloadOnly ? <DownloadIcon /> : <ExternalLinkAltIcon />}
          href={uri}
          component="a"
          iconPosition="end"
          onClick={(event) => {
            event.preventDefault();
            setLoading(true);
            openStorage(downloadOnly ? 'DOWNLOAD' : 'RENDER');
          }}
        >
          <Truncate content={uri} position="middle" trailingNumChars={30} />
        </Button>
      </FlexItem>
      {!downloadOnly && (
        <FlexItem>
          <Button
            variant="link"
            isInline
            icon={<DownloadIcon />}
            aria-label="Download artifact"
            href={uri}
            component="a"
            onClick={(event) => {
              event.preventDefault();
              setLoading(true);
              openStorage('DOWNLOAD');
            }}
          />
        </FlexItem>
      )}
    </Flex>
  );
};
