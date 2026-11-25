import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ExternalDataLoader, type ExternalDataMap } from '../ExternalDataLoader';
import { wizardFormReducer, type WizardFormState } from '../useDeploymentWizardReducer';
import type { WizardField } from '../../../shared/types/form-data';

it.each([false, true])(
  'should initialize selection with loaded data (initially loaded: %s)',
  (initiallyLoaded) => {
    const commits: { loaded: boolean; selection: unknown }[] = [];
    let snapshot: { loaded: boolean; data: string; loadError?: Error } = {
      loaded: initiallyLoaded,
      data: initiallyLoaded ? 'automatic' : 'manual',
    };
    const getInitialFieldData = jest.fn((_saved: unknown, data: unknown) => data);
    const field: WizardField = {
      id: 'probe',
      type: 'addition',
      isActive: () => true,
      reducerFunctions: { setFieldData: (value) => value, getInitialFieldData },
      externalDataHook: () => snapshot,
      component: () => null,
    };
    const formState = {} as WizardFormState;
    const Harness = () => {
      const [externalData, setExternalData] = React.useState<ExternalDataMap>({});
      const [state, dispatch] = React.useReducer(wizardFormReducer, {
        fieldValues: {},
        initialValues: { probe: 'manual' },
      });
      React.useLayoutEffect(() => {
        commits.push({
          loaded: Object.values(externalData).some(({ loaded }) => loaded),
          selection: state.initialValues.probe,
        });
      });
      return (
        <>
          <ExternalDataLoader
            fields={[field]}
            formState={formState}
            setExternalData={setExternalData}
            dispatch={dispatch}
          />
          <button
            type="button"
            onClick={() =>
              dispatch({ type: 'setFieldData', payload: { id: 'probe', data: 'manual choice' } })
            }
          >
            Choose Manual
          </button>
          <output>{String({ ...state.initialValues, ...state.fieldValues }.probe)}</output>
          {Object.values(externalData).map(({ loadError }) => loadError?.message)}
        </>
      );
    };
    const tree = () => (
      <React.StrictMode>
        <Harness />
      </React.StrictMode>
    );
    const { rerender } = render(tree());
    if (!initiallyLoaded) {
      snapshot = { loaded: false, data: 'manual', loadError: new Error('Forbidden') };
      rerender(tree());
      expect(screen.getByText('Forbidden')).toBeInTheDocument();
      expect(getInitialFieldData).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Choose Manual' }));
      snapshot = { loaded: true, data: 'automatic' };
      rerender(tree());
    }
    if (!initiallyLoaded) {
      expect(screen.getByRole('status')).toHaveTextContent('manual choice');
    }
    const loadedCommits = commits.filter(({ loaded }) => loaded);
    expect(loadedCommits.length).toBeGreaterThan(0);
    expect(loadedCommits.map(({ selection }) => selection)).toEqual(
      loadedCommits.map(() => 'automatic'),
    );
    getInitialFieldData.mockClear();
    snapshot = { loaded: true, data: 'another selection' };
    rerender(tree());
    expect(getInitialFieldData).not.toHaveBeenCalled();
  },
);
