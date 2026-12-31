import React from 'react';
import {
  Card,
  CardBody,
  CardTitle,
  Flex,
  FlexItem,
  HelperText,
  HelperTextItem,
  Label,
  List,
  ListItem,
  Skeleton,
} from '@patternfly/react-core';
import { Link } from 'react-router-dom';
import { DeploymentMode } from 'mod-arch-core';
import type { ConnectionAssetSummary } from '~/app/types';
import { dataRegistryAssetDetailsRoute } from '~/app/routes';
import { DEPLOYMENT_MODE } from '~/app/utilities/const';
import { getConnectedAssetsErrorMessage } from '~/app/utilities/connectedAssets';

type ConnectedAssetsCardProps = {
  project: string;
  assets: ConnectionAssetSummary[];
  loaded: boolean;
  error?: Error;
};

const ConnectedAssetsCard: React.FC<ConnectedAssetsCardProps> = ({
  project,
  assets,
  loaded,
  error,
}) => (
  <Card data-testid="connection-connected-assets-card">
    <CardTitle>
      <Flex alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem>Connected assets</FlexItem>
        {loaded && !error && (
          <FlexItem>
            <Label color="grey" data-testid="connection-connected-assets-count">
              {assets.length}
            </Label>
          </FlexItem>
        )}
      </Flex>
    </CardTitle>
    <CardBody>
      {error && (
        <HelperText>
          <HelperTextItem variant="error" role="alert">
            Unable to load connected assets. {getConnectedAssetsErrorMessage(error)}
          </HelperTextItem>
        </HelperText>
      )}
      {!error && !loaded && <Skeleton screenreaderText="Loading connected assets" />}
      {!error && loaded && assets.length === 0 && (
        <span>No registered assets use this connection.</span>
      )}
      {!error && loaded && assets.length > 0 && (
        <List isPlain>
          {assets.map((asset) => {
            const label = asset.display_name || asset.name;
            return (
              <ListItem key={asset.uuid}>
                {DEPLOYMENT_MODE === DeploymentMode.Federated ? (
                  <Link
                    to={dataRegistryAssetDetailsRoute(project, asset)}
                    data-testid={`connection-connected-asset-${asset.uuid}`}
                  >
                    {label}
                  </Link>
                ) : (
                  label
                )}
              </ListItem>
            );
          })}
        </List>
      )}
    </CardBody>
  </Card>
);

export default ConnectedAssetsCard;
