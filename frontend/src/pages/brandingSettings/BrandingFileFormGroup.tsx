import * as React from 'react';
import {
  FileUpload,
  Flex,
  FlexItem,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
} from '@patternfly/react-core';
import { getBrandingFileUrl } from '#~/services/brandingSettingsService';
import useNotification from '#~/utilities/useNotification';
import BrandingChosenFilePreview from './BrandingChosenFilePreview';
import BrandingPreview from './BrandingPreview';
import { BRANDING_FILE_MAX_KIB } from './const';
import { canPreviewStoredFile, getSlotTypes, isIconSlot } from './fileUtils';
import type { BrandingFileEdit, BrandingSettings, BrandingSlot } from './types';

type BrandingFileFormGroupProps = {
  slot: BrandingSlot;
  label: string;
  /** The label with its section: both sections have a "Logo image". */
  fullLabel: string;
  /** What applies without a file, or with one logo of the two. */
  helperText: string;
  edit?: BrandingFileEdit;
  stored: BrandingSettings;
  error?: string;
  isDark?: boolean;
  isDisabled: boolean;
  onChoose: (file: File) => void;
  onRemove: () => void;
};

const BrandingFileFormGroup: React.FC<BrandingFileFormGroupProps> = ({
  slot,
  label,
  fullLabel,
  helperText,
  edit,
  stored,
  error,
  isDark = false,
  isDisabled,
  onChoose,
  onRemove,
}) => {
  const notification = useNotification();
  const id = `branding-${slot}`;
  const helperId = `${id}-helper`;
  const errorId = `${id}-error`;
  const describedBy = `${errorId} ${helperId}`;
  const types = getSlotTypes(slot);
  const typeNames = Object.keys(types).map((extension) => extension.slice(1).toUpperCase());
  const chosen = typeof edit === 'object' ? edit : undefined;
  const usableFile = chosen && !chosen.isChecking && !chosen.problem ? chosen.file : undefined;
  const storedFile = edit ? undefined : stored.files[slot];
  const canPreviewStored = !!storedFile && canPreviewStoredFile(storedFile, stored.status);
  const previewProps = {
    alt: `Preview of ${fullLabel}`,
    isDark,
    isIcon: isIconSlot(slot),
    'data-testid': `branding-preview-${slot}`,
  };

  return (
    // A group, because FileUpload cannot connect its file name and buttons with the label and the error.
    <FormGroup
      role="group"
      label={label}
      fieldId={id}
      aria-describedby={describedBy}
      data-testid={`branding-file-${slot}`}
    >
      <Flex direction={{ default: 'column' }} gap={{ default: 'gapMd' }}>
        <FlexItem>
          <FileUpload
            id={id}
            data-testid={id}
            filename={chosen?.file.name ?? storedFile?.key ?? ''}
            filenameAriaLabel={fullLabel}
            filenamePlaceholder="Drag and drop a file or upload one"
            browseButtonText="Upload"
            browseButtonAriaDescribedby={describedBy}
            clearButtonText="Remove"
            hideDefaultPreview
            isDisabled={isDisabled}
            onClearClick={onRemove}
            dropzoneProps={{
              accept: Object.fromEntries(
                Object.entries(types).map(([extension, type]) => [type, [extension]]),
              ),
              disabled: isDisabled,
              // Not onFileInputChange, which reports a file from the file dialog twice. A file of a wrong type
              // is chosen too: the field then says what is wrong.
              onDrop: (accepted, rejections) => {
                const files = [...accepted, ...rejections.map(({ file }) => file)];
                if (files.length === 1) {
                  onChoose(files[0]);
                } else if (files.length > 1) {
                  notification.warning(
                    'None of the dropped files is used',
                    `${fullLabel} takes one file. Drop one file at a time.`,
                  );
                }
              },
            }}
          />
        </FlexItem>
        {usableFile ? (
          <FlexItem>
            <BrandingChosenFilePreview {...previewProps} slot={slot} file={usableFile} />
          </FlexItem>
        ) : null}
        {storedFile && canPreviewStored ? (
          <FlexItem>
            <BrandingPreview {...previewProps} src={getBrandingFileUrl(slot, storedFile.sha256)} />
          </FlexItem>
        ) : null}
      </Flex>
      <div
        aria-live="polite"
        className="pf-v6-u-screen-reader"
        data-testid={`branding-chosen-${slot}`}
      >
        {usableFile ? `${fullLabel}: ${usableFile.name} is selected.` : ''}
      </div>
      <FormHelperText>
        <HelperText id={errorId} isLiveRegion>
          {error ? (
            <HelperTextItem
              variant="error"
              className="pf-v6-u-mb-xs"
              data-testid={`branding-error-${slot}`}
            >
              {error}
            </HelperTextItem>
          ) : null}
        </HelperText>
        <HelperText id={helperId}>
          {storedFile && !canPreviewStored ? (
            <HelperTextItem data-testid={`branding-no-preview-${slot}`}>
              There is no preview, because the dashboard has not accepted the stored file.
            </HelperTextItem>
          ) : null}
          <HelperTextItem data-testid={`branding-helper-${slot}`}>
            {`${typeNames.join(', ')}, up to ${BRANDING_FILE_MAX_KIB} KiB. ${helperText}`}
          </HelperTextItem>
        </HelperText>
      </FormHelperText>
    </FormGroup>
  );
};

export default BrandingFileFormGroup;
