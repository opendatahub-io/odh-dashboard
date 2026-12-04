import React, { act } from 'react';
import { render, screen, fireEvent, renderHook } from '@testing-library/react';
import { type ZodIssue } from 'zod';
import { useIsAreaAvailable, type IsAreaAvailableStatus } from '@odh-dashboard/plugin-core/areas';
import { ServingRuntimeModelType } from '@odh-dashboard/model-serving/shared';
import { mockExtensions } from '../../../../__tests__/mockUtils';
import {
  ModelTypeSelectField,
  modelTypeSelectFieldSchema,
  useModelTypeField,
} from '../ModelTypeSelectField';
import { ModelTypeLabel } from '../../../../shared/types/form-data';

jest.mock('@odh-dashboard/plugin-core');
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockAreaStatus = (status: boolean): IsAreaAvailableStatus => ({
  status,
  devFlags: null,
  featureFlags: null,
  reliantAreas: null,
  requiredCapabilities: null,
  requiredComponents: null,
});

describe('ModelTypeSelectField', () => {
  beforeEach(() => {
    mockExtensions([]);
    mockUseIsAreaAvailable.mockReturnValue(mockAreaStatus(true));
  });

  describe('Schema validation', () => {
    it('should validate predictive', () => {
      const result = modelTypeSelectFieldSchema.safeParse({
        type: ServingRuntimeModelType.PREDICTIVE,
      });
      expect(result.success).toBe(true);
      expect(result.data).toEqual({
        type: ServingRuntimeModelType.PREDICTIVE,
      });
    });

    it('should validate generative-model', () => {
      const result = modelTypeSelectFieldSchema.safeParse({
        type: ServingRuntimeModelType.GENERATIVE,
      });
      expect(result.success).toBe(true);
      expect(result.data).toEqual({
        type: ServingRuntimeModelType.GENERATIVE,
      });
    });

    it('should reject invalid values', () => {
      const result = modelTypeSelectFieldSchema.safeParse('invalid-model');
      expect(result.success).toBe(false);
    });

    it('should show required error for undefined', () => {
      const result = modelTypeSelectFieldSchema.safeParse(undefined);
      expect(result.success).toBe(false);
    });
  });

  describe('useModelTypeField hook', () => {
    it('should initialize with undefined by default', () => {
      const { result } = renderHook(() => useModelTypeField());
      expect(result.current.data).toBeUndefined();
    });

    it('should initialize with existing data', () => {
      const { result } = renderHook(() =>
        useModelTypeField({ type: ServingRuntimeModelType.PREDICTIVE }),
      );
      expect(result.current.data).toEqual({
        type: ServingRuntimeModelType.PREDICTIVE,
      });
    });

    it('should clear predictive selection when KServe is unavailable', () => {
      mockUseIsAreaAvailable.mockReturnValue(mockAreaStatus(false));
      const { result } = renderHook(() =>
        useModelTypeField({ type: ServingRuntimeModelType.PREDICTIVE }),
      );
      expect(result.current.data).toBeUndefined();
    });

    it('should update model type', () => {
      const { result } = renderHook(() => useModelTypeField());
      act(() => {
        result.current.setData({ type: ServingRuntimeModelType.GENERATIVE });
      });
      expect(result.current.data).toEqual({
        type: ServingRuntimeModelType.GENERATIVE,
      });
    });
  });

  describe('Component', () => {
    const mockSetModelType = jest.fn();

    beforeEach(() => {
      jest.clearAllMocks();
      mockUseIsAreaAvailable.mockReturnValue(mockAreaStatus(true));
    });

    it('should render with default props', () => {
      render(<ModelTypeSelectField externalData={{ data: { extraOptions: [], forced: false } }} />);
      expect(screen.getByRole('button')).toBeInTheDocument();
      expect(screen.getByText('Select model type')).toBeInTheDocument();
    });

    it('should render with selected value', () => {
      render(
        <ModelTypeSelectField
          modelType={{ type: ServingRuntimeModelType.PREDICTIVE }}
          externalData={{ data: { extraOptions: [], forced: false } }}
        />,
      );
      expect(screen.getByText(ModelTypeLabel.PREDICTIVE)).toBeInTheDocument();
    });

    it('should call setModelType on valid selection', async () => {
      render(
        <ModelTypeSelectField
          setModelType={mockSetModelType}
          externalData={{ data: { extraOptions: [], forced: false } }}
        />,
      );
      const button = screen.getByRole('button');

      await act(async () => {
        fireEvent.click(button);
      });
      const option = screen.getByText(ModelTypeLabel.GENERATIVE);
      await act(async () => {
        fireEvent.click(option);
      });

      expect(mockSetModelType).toHaveBeenCalledWith({
        type: ServingRuntimeModelType.GENERATIVE,
      });
    });

    it('should display validation errors', () => {
      const validationIssues: ZodIssue[] = [
        {
          code: 'custom',
          message: 'Select a model type.',
          path: [],
        },
      ];
      render(
        <ModelTypeSelectField
          validationIssues={validationIssues}
          externalData={{ data: { extraOptions: [], forced: false } }}
        />,
      );
      expect(screen.getByText('Select a model type.')).toBeInTheDocument();
    });

    it('should render both model type options when KServe is available', async () => {
      render(<ModelTypeSelectField externalData={{ data: { extraOptions: [], forced: false } }} />);
      const button = screen.getByRole('button');

      await act(async () => {
        fireEvent.click(button);
      });

      expect(screen.getByText(ModelTypeLabel.PREDICTIVE)).toBeInTheDocument();
      expect(screen.getByText(ModelTypeLabel.GENERATIVE)).toBeInTheDocument();
    });

    it('should hide predictive option when KServe is unavailable', async () => {
      mockUseIsAreaAvailable.mockReturnValue(mockAreaStatus(false));
      render(<ModelTypeSelectField externalData={{ data: { extraOptions: [], forced: false } }} />);
      const button = screen.getByRole('button');

      await act(async () => {
        fireEvent.click(button);
      });

      expect(screen.queryByText(ModelTypeLabel.PREDICTIVE)).not.toBeInTheDocument();
      expect(screen.getByText(ModelTypeLabel.GENERATIVE)).toBeInTheDocument();
    });

    it('should render extra options', async () => {
      render(
        <ModelTypeSelectField
          externalData={{
            data: { extraOptions: [{ key: 'extra-option', label: 'Extra Option' }], forced: false },
          }}
        />,
      );
      const button = screen.getByRole('button');

      await act(async () => {
        fireEvent.click(button);
      });
      expect(screen.getByText('Extra Option')).toBeInTheDocument();
    });

    it('should disable model type select when forced', () => {
      render(<ModelTypeSelectField externalData={{ data: { extraOptions: [], forced: true } }} />);
      expect(screen.getByRole('button', { name: 'Options menu' })).toHaveClass('pf-m-disabled');
    });
  });
});
