import React from 'react';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import type { Deployment } from '../../../extension-points';
import { isWizardFieldExtractorExtension } from '../../../extension-points/deployment-wizard';

/**
 * Extracted field data from a deployment, keyed by field ID.
 */
export type ExtractedFieldData = Record<string, unknown>;

/**
 * Hook that extracts initial data for dynamic wizard fields from a deployment.
 * This is used when editing an existing deployment to populate the wizard fields
 * with their current values.
 *
 * Extractors assume a well-formed spec, but the deployment may come from in-progress YAML
 * (e.g. `refs: [null]` mid-edit). A throwing extractor is reported in `fieldExtractionErrors`
 * instead of crashing render, and the other fields are still extracted.
 *
 * @param deployment - The deployment to extract data from, or undefined if creating new
 * @returns Object containing extracted field data, loading state, and errors
 */
export const useWizardFieldExtractors = (
  deployment?: Deployment | null,
): {
  extractedFieldData: ExtractedFieldData;
  fieldExtractionErrors: string[];
  extractorsLoaded: boolean;
  extractorErrors: unknown[];
} => {
  const [extractorExtensions, extractorsLoaded, extractorErrors] = useResolvedExtensions(
    isWizardFieldExtractorExtension,
  );

  const { extractedFieldData, fieldExtractionErrors } = React.useMemo(() => {
    const result: ExtractedFieldData = {};
    const errors: string[] = [];

    if (!deployment) {
      return { extractedFieldData: result, fieldExtractionErrors: errors };
    }

    for (const extractor of extractorExtensions) {
      const { fieldId, platform, extract } = extractor.properties;
      // Only extract if the platform matches
      if (platform === 'all' || platform === deployment.modelServingPlatformId) {
        try {
          const extractedValue = extract(deployment);
          if (extractedValue !== undefined) {
            result[fieldId] = extractedValue;
          }
        } catch {
          errors.push(`Could not read the "${fieldId}" field from this deployment configuration`);
        }
      }
    }

    return { extractedFieldData: result, fieldExtractionErrors: errors };
  }, [deployment, extractorExtensions]);

  return {
    extractedFieldData,
    fieldExtractionErrors,
    extractorsLoaded,
    extractorErrors,
  };
};
