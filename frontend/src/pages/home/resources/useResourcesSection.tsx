import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  PageSection,
  Stack,
  StackItem,
  ContentVariants,
} from '@patternfly/react-core';
import { ExclamationCircleIcon } from '@patternfly/react-icons';
import { useBrowserStorage } from '@odh-dashboard/ui-core/utilities';
import { CollapsibleSection } from '@odh-dashboard/ui-core';
import OdhDocCard from '#~/components/OdhDocCard';
import ScrolledGallery from '#~/concepts/design/ScrolledGallery';
import { useSpecifiedResources } from './useSpecifiedResources';

const includedCards = [
  { name: 'create-jupyter-notebook', kind: 'OdhQuickStart' },
  { name: 'rhoai-tutorial-fraud', kind: 'OdhDocument' },
  { name: 'rhoai-tutorial-hospital-helpdesk', kind: 'OdhDocument' },
  { name: 'rhoai-documentation', kind: 'OdhDocument' },
  { name: 'watson-x-use-case', kind: 'OdhDocument' },
  { name: 'openvino-inference-notebook', kind: 'OdhQuickStart' },
];

export const useResourcesSection = (): React.ReactNode => {
  const { docs, loaded, loadError } = useSpecifiedResources(includedCards);
  const [resourcesOpen, setResourcesOpen] = useBrowserStorage<boolean>(
    'odh.home.learning-resources.open',
    true,
    true,
    false,
  );

  if (!loadError && (!loaded || docs.length === 0)) {
    return null;
  }

  return (
    <PageSection
      variant="secondary"
      hasBodyWrapper={false}
      data-testid="landing-page-learning-resources"
    >
      <CollapsibleSection
        title="Get oriented with learning resources"
        titleVariant={ContentVariants.h2}
        open={resourcesOpen}
        setOpen={setResourcesOpen}
      >
        <Stack hasGutter>
          {loadError ? (
            <EmptyState
              headingLevel="h3"
              icon={ExclamationCircleIcon}
              titleText="Error loading learning resources"
              variant={EmptyStateVariant.lg}
              data-id="error-empty-state"
              data-testid="error-empty-state"
            >
              <EmptyStateBody>{loadError.message}</EmptyStateBody>
            </EmptyState>
          ) : (
            <ScrolledGallery count={docs.length} childWidth="330px">
              {docs.map((doc) => (
                <OdhDocCard
                  data-testid={`resource-card-${doc.metadata.name}`}
                  key={`${doc.metadata.name}`}
                  odhDoc={doc}
                  isGlass
                  showFavorite={false}
                />
              ))}
            </ScrolledGallery>
          )}

          <StackItem>
            <Button
              data-testid="goto-learning-resources-link"
              isInline
              variant="link"
              component={(props) => <Link {...props} to="/learning-resources" />}
            >
              Go to <b>Learning resources</b>
            </Button>
          </StackItem>
        </Stack>
      </CollapsibleSection>
    </PageSection>
  );
};
