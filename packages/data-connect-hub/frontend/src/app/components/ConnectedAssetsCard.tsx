import React from 'react';
import {
  Badge,
  Card,
  CardBody,
  CardTitle,
  Flex,
  FlexItem,
  List,
  ListItem,
} from '@patternfly/react-core';
import { Link } from 'react-router-dom';
import { DeploymentMode } from 'mod-arch-core';
import type { ConnectedAsset } from '~/app/types';
import { dataRegistryAssetDetailsRoute } from '~/app/routes';
import { DEPLOYMENT_MODE } from '~/app/utilities/const';

type ConnectedAssetsCardProps = {
  project: string;
  assets: ConnectedAsset[];
};

const ConnectedAssetsCard: React.FC<ConnectedAssetsCardProps> = ({ project, assets }) => (
  <Card data-testid="connected-assets-card">
    <CardTitle>
      <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem>Connected assets</FlexItem>
        <FlexItem>
          <Badge isRead data-testid="connected-assets-count">
            {assets.length}
          </Badge>
        </FlexItem>
      </Flex>
    </CardTitle>
    <CardBody>
      <List isPlain data-testid="connected-assets-list">
        {assets.map((asset) => {
          const label = asset.display_name || asset.name;
          return (
            <ListItem key={asset.uuid}>
              {DEPLOYMENT_MODE === DeploymentMode.Federated ? (
                <Link
                  to={dataRegistryAssetDetailsRoute(project, asset)}
                  data-testid={`connected-asset-link-${asset.uuid}`}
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
    </CardBody>
  </Card>
);

export default ConnectedAssetsCard;
