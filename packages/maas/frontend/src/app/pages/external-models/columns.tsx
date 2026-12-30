import type { TrackEvent } from '@odh-dashboard/analytics/types';
import { SortableData } from '@odh-dashboard/ui-core';
import {
  ExternalModelsInfoPopoverLocation,
  MaaSEvents,
  ExternalModelsInfoPopoverTarget,
  ExternalModelsInfoPopoverViewedProperties,
} from '~/app/types/event-tracking';
import { ExternalModel } from '~/app/types/external-models';
import { normalizePhase } from '~/app/utilities/phaseLabelUtils';

export const createExternalModelsColumns = (
  trackEvent: TrackEvent,
): SortableData<ExternalModel>[] => [
  {
    label: '',
    field: 'expand',
    sortable: false,
  },
  {
    label: 'Model',
    field: 'model',
    width: 30,
    sortable: (a: ExternalModel, b: ExternalModel): number =>
      (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name),
  },
  {
    label: 'Status',
    field: 'phase',
    width: 20,
    sortable: (a: ExternalModel, b: ExternalModel): number =>
      normalizePhase(a.phase).localeCompare(normalizePhase(b.phase)),
    info: {
      popover: 'The status of the external model and its provider routing.',
      popoverProps: {
        onShow: (): void => {
          trackEvent(MaaSEvents.EXTERNAL_MODELS_INFO_POPOVER_VIEWED, {
            infoTarget: ExternalModelsInfoPopoverTarget.COLUMN_STATUS,
            location: ExternalModelsInfoPopoverLocation.TABLE_HEADER,
          } satisfies ExternalModelsInfoPopoverViewedProperties);
        },
      },
    },
  },
  {
    label: 'Provider references',
    field: 'providerRefs',
    width: 25,
    sortable: false,
    info: {
      popover:
        'The provider that supplies the endpoint and credentials for this model. A model can reference multiple providers for load balancing.',
      popoverProps: {
        onShow: (): void => {
          trackEvent(MaaSEvents.EXTERNAL_MODELS_INFO_POPOVER_VIEWED, {
            infoTarget: ExternalModelsInfoPopoverTarget.COLUMN_EXTERNAL_PROVIDER,
            location: ExternalModelsInfoPopoverLocation.TABLE_HEADER,
          } satisfies ExternalModelsInfoPopoverViewedProperties);
        },
      },
    },
  },
  {
    label: 'User access',
    field: 'userAccess',
    width: 20,
    sortable: false,
    info: { popover: 'The audience configured to access this model.' },
  },
  { label: '', field: 'kebab', sortable: false },
];
