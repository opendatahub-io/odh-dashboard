import React from 'react';
import {
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  Flex,
  FlexItem,
  Label,
  Popover,
  Skeleton,
} from '@patternfly/react-core';
import { CheckCircleIcon } from '@patternfly/react-icons';
import { Link } from 'react-router-dom';
import { CatalogModel, CatalogSource } from '~/app/modelCatalogTypes';
import { catalogModelDetailsTabFromModel } from '~/app/routes/modelCatalog/catalogModel';
import { getLabels, getValueLabels } from '~/app/pages/modelRegistry/screens/utils';
import {
  isModelValidated,
  isRedHatModel,
  getModelName,
  getHfAccessLabelVariant,
} from '~/app/pages/modelCatalog/utils/modelCatalogUtils';
import {
  MODEL_CATALOG_POPOVER_MESSAGES,
  CATALOG_VALUE_LABEL_KEYS,
  ModelDetailsTab,
} from '~/concepts/modelCatalog/const';
import { useUserInteraction } from '~/concepts/userInteraction';
import { ModelCatalogContext } from '~/app/context/modelCatalog/ModelCatalogContext';
import {
  MODEL_CATALOG_EVENTS,
  buildModelCatalogDetailsNavigationState,
} from '~/app/pages/modelCatalog/tracking';
import {
  getModelCatalogIsAccessGranted,
  getModelCatalogTrackingHfAccessType,
} from '~/app/pages/modelCatalog/tracking/modelCatalogEngagementTracking';
import ModelCatalogLabels from './ModelCatalogLabels';
import ModelCatalogCardBody from './ModelCatalogCardBody';
import ModelCatalogAccessLabel from './ModelCatalogAccessLabel';

type ModelCatalogCardProps = {
  model: CatalogModel;
  source: CatalogSource | undefined;
};

const ModelCatalogCard: React.FC<ModelCatalogCardProps> = ({ model, source }) => {
  const allLabels = model.customProperties ? getLabels(model.customProperties) : [];
  const valueLabels = model.customProperties
    ? getValueLabels(model.customProperties, CATALOG_VALUE_LABEL_KEYS)
    : [];
  const isValidated = isModelValidated(model);
  const isRedHat = isRedHatModel(model);
  const accessLabelVariant = getHfAccessLabelVariant(model);
  const isGatedAccessDenied = accessLabelVariant === 'gated-denied';
  const { trackSimpleEvent } = useUserInteraction();
  const { filters, performanceViewEnabled, getPerformanceFilterDefaultValue } =
    React.useContext(ModelCatalogContext);

  const cardNameDetailsNavigationState = React.useMemo(
    () =>
      buildModelCatalogDetailsNavigationState('cardName', filters, {
        performanceViewEnabled,
        getPerformanceFilterDefaultValue,
      }),
    [filters, performanceViewEnabled, getPerformanceFilterDefaultValue],
  );

  const handleValidatedLabelClicked = React.useCallback(() => {
    trackSimpleEvent(MODEL_CATALOG_EVENTS.VALIDATED_LABEL_CLICKED, {
      modelName: getModelName(model.name),
    });
  }, [model.name, trackSimpleEvent]);

  const handleModelSelected = React.useCallback(() => {
    trackSimpleEvent(MODEL_CATALOG_EVENTS.MODEL_SELECTED, {
      hfAccessType: getModelCatalogTrackingHfAccessType(model),
      isAccessGranted: getModelCatalogIsAccessGranted(model),
    });
  }, [model, trackSimpleEvent]);

  const showHeaderLabels = isValidated || isRedHat || accessLabelVariant || source;

  return (
    <Card isFullHeight data-testid="model-catalog-card" key={`${model.name}/${model.source_id}`}>
      <CardHeader>
        <Flex
          alignItems={{ default: 'alignItemsFlexStart' }}
          justifyContent={{ default: 'justifyContentSpaceBetween' }}
          flexWrap={{ default: 'nowrap' }}
          fullWidth={{ default: 'fullWidth' }}
          gap={{ default: 'gapXs' }}
          className="pf-v6-u-mb-md"
        >
          <FlexItem>
            {model.logo ? (
              <img src={model.logo} alt="model logo" style={{ height: '56px', width: '56px' }} />
            ) : (
              <Skeleton
                shape="square"
                width="56px"
                height="56px"
                screenreaderText="Brand image loading"
              />
            )}
          </FlexItem>
          {showHeaderLabels && (
            <FlexItem>
              <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                {isValidated && (
                  <Popover bodyContent={MODEL_CATALOG_POPOVER_MESSAGES.VALIDATED}>
                    <Label
                      variant="outline"
                      isClickable
                      status="success"
                      icon={<CheckCircleIcon />}
                      onClick={handleValidatedLabelClicked}
                    >
                      Validated
                    </Label>
                  </Popover>
                )}
                {isRedHat && (
                  <Popover bodyContent={MODEL_CATALOG_POPOVER_MESSAGES.RED_HAT}>
                    <Label color="grey" isClickable>
                      Red Hat
                    </Label>
                  </Popover>
                )}
                {!isValidated && !isRedHat && accessLabelVariant ? (
                  <ModelCatalogAccessLabel variant={accessLabelVariant} />
                ) : (
                  !isValidated &&
                  !isRedHat &&
                  source && <Label data-testid="model-catalog-source-label">{source.name}</Label>
                )}
              </Flex>
            </FlexItem>
          )}
        </Flex>
        <CardTitle>
          <Link
            to={catalogModelDetailsTabFromModel(ModelDetailsTab.OVERVIEW, model.name, source?.id)}
            state={cardNameDetailsNavigationState}
            onClick={handleModelSelected}
          >
            <Button
              data-testid="model-catalog-detail-link"
              variant="link"
              tabIndex={-1}
              isInline
              style={{
                fontSize: 'var(--pf-t--global--font--size--body--default)',
                fontWeight: 'var(--pf-t--global--font--weight--body--bold)',
              }}
            >
              <span data-testid="model-catalog-card-name">{getModelName(model.name)}</span>
            </Button>
          </Link>
        </CardTitle>
      </CardHeader>
      {!isGatedAccessDenied && (
        <>
          <CardBody>
            <ModelCatalogCardBody model={model} isValidated={isValidated} source={source} />
          </CardBody>
          <CardFooter>
            <ModelCatalogLabels
              tasks={model.tasks ?? []}
              validatedTasks={model.validatedTasks}
              provider={model.provider}
              labels={[...allLabels.filter((label) => label !== 'validated'), ...valueLabels]}
              numLabels={isValidated ? 2 : 3}
            />
          </CardFooter>
        </>
      )}
    </Card>
  );
};

export default ModelCatalogCard;
