import * as React from 'react';
import {
  Alert,
  Card,
  CardBody,
  CardTitle,
  Flex,
  FlexItem,
  Grid,
  GridItem,
  Label,
  List,
  ListItem,
  PageSection,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { RhUiPlugIcon } from '@patternfly/react-icons';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import ExternalLink from '#~/components/ExternalLink';
import { ODH_PRODUCT_NAME } from '#~/utilities/const';
import './CommunityPlugins.scss';

const COMMUNITY_PLUGINS_URL = 'https://red.ht/rh-ai-cp';

const communityPluginsTitle = (
  <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
    <FlexItem>
      <span className="odh-community-plugins__title-icon" aria-hidden>
        <RhUiPlugIcon />
      </span>
    </FlexItem>
    <FlexItem>Community plugins</FlexItem>
    <FlexItem>
      <Label color="orange">Unsupported</Label>
    </FlexItem>
  </Flex>
);

const CommunityPlugins: React.FC = () => (
  <ApplicationsPage loaded empty={false} title={communityPluginsTitle}>
    <PageSection data-testid="community-plugins-page" hasBodyWrapper={false} isWidthLimited>
      <Grid hasGutter>
        <GridItem md={8}>
          <Stack hasGutter>
            <StackItem>
              <Alert
                isInline
                variant="warning"
                title="Community plugins are not supported by Red Hat."
                data-testid="community-plugins-unsupported-alert"
              >
                Community plugins are optional extensions outside of the supported Red Hat OpenShift
                AI product. They are not covered by Red Hat support entitlements or SLAs, and Red
                Hat does not guarantee security review, compatibility, or upgrade paths. Enabling
                them will expose additional capabilities in the {ODH_PRODUCT_NAME} dashboard,
                including actions that can affect cluster resources.
              </Alert>
            </StackItem>
            <StackItem>
              <Card data-testid="community-plugins-description">
                <CardTitle component="h2">Description</CardTitle>
                <CardBody>
                  Community plugins extend {ODH_PRODUCT_NAME} with optional capabilities that are
                  not part of the supported product. They allow you to test these capabilities
                  inside {ODH_PRODUCT_NAME}, instead of in a completely different user interface.
                  Once enabled on your cluster, Community plugins appear in the left navigation so
                  users can discover and use them.
                </CardBody>
              </Card>
            </StackItem>
            <StackItem>
              <Card data-testid="community-plugins-setup">
                <CardTitle component="h2">How to enable community plugins</CardTitle>
                <CardBody>
                  <Stack hasGutter>
                    <StackItem>
                      <ExternalLink
                        text="View setup instructions"
                        to={COMMUNITY_PLUGINS_URL}
                        testId="community-plugins-setup-instructions"
                      />
                    </StackItem>
                    <StackItem>
                      After installation completes and the dashboard redeploys, refresh the{' '}
                      {ODH_PRODUCT_NAME} dashboard. Confirm Community plugins appears in the left
                      navigation.
                    </StackItem>
                  </Stack>
                </CardBody>
              </Card>
            </StackItem>
          </Stack>
        </GridItem>
        <GridItem md={4}>
          <Card data-testid="community-plugins-benefits">
            <CardTitle component="h2">What you get when enabled</CardTitle>
            <CardBody>
              <List>
                <ListItem>A Community plugins entry in the left navigation</ListItem>
                <ListItem>A catalog to discover and install community plugins</ListItem>
                <ListItem>
                  Optional capabilities you can try directly within the {ODH_PRODUCT_NAME} Dashboard
                </ListItem>
              </List>
            </CardBody>
          </Card>
        </GridItem>
      </Grid>
    </PageSection>
  </ApplicationsPage>
);

export default CommunityPlugins;
