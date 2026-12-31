import * as React from 'react';
import BrandingFileFormGroup from './BrandingFileFormGroup';
import BrandingLogoCards from './BrandingLogoCards';
import { BRANDING_SECTION_SLOTS } from './const';
import { getFileLabel, hasFile, isStoredFileRemoved } from './fileUtils';
import type {
  BrandingFilesState,
  BrandingSectionId,
  BrandingSettings,
  BrandingSlot,
} from './types';

type BrandingVisualAssetsProps = {
  section: BrandingSectionId;
  files: BrandingFilesState;
  stored: BrandingSettings;
  errors: Partial<Record<BrandingSlot, string>>;
  isDisabled: boolean;
  onChooseCard: (isDual: boolean) => void;
  onChooseFile: (slot: BrandingSlot, file: File) => void;
  onRemoveFile: (slot: BrandingSlot) => void;
};

const HELPER_TEXTS: Record<
  BrandingSectionId,
  Record<'single' | 'light' | 'dark' | 'icon' | 'withoutLogo', string>
> = {
  dashboard: {
    single: 'Used in light and dark themes. The default logo is used when this is empty.',
    light: 'The default logo is used when both logos are empty.',
    dark: 'If you upload only one logo, it is used in light and dark themes.',
    icon: 'The default icon is used when this is empty.',
    withoutLogo: 'The default logo is then used.',
  },
  portal: {
    single:
      'Used in light and dark themes, in place of the dashboard logos. The portal uses those when this is empty.',
    light: 'The portal uses the dashboard logos when both logos are empty.',
    dark: 'If you upload only one logo, it is used in light and dark themes, in place of the dashboard logos.',
    icon: 'The portal uses the dashboard tab icon when this is empty.',
    withoutLogo: 'The portal then uses the dashboard logos.',
  },
};

/** The logos and the tab icon of one section. */
const BrandingVisualAssets: React.FC<BrandingVisualAssetsProps> = ({
  section,
  files,
  stored,
  errors,
  isDisabled,
  onChooseCard,
  onChooseFile,
  onRemoveFile,
}) => {
  const { light, dark, icon } = BRANDING_SECTION_SLOTS[section];
  const helperTexts = HELPER_TEXTS[section];

  const renderField = (slot: BrandingSlot, label: string, helperText: string, isDark = false) => (
    <BrandingFileFormGroup
      slot={slot}
      label={label}
      fullLabel={getFileLabel(slot, files)}
      helperText={helperText}
      edit={files.edits[slot]}
      stored={stored}
      error={errors[slot]}
      isDark={isDark}
      isDisabled={isDisabled}
      onChoose={(file) => onChooseFile(slot, file)}
      onRemove={() => onRemoveFile(slot)}
    />
  );

  return (
    <>
      <BrandingLogoCards
        section={section}
        isDual={files.isDual[section]}
        darkLogoNote={
          !files.isDual[section] && stored.files[dark] && !isStoredFileRemoved(files.edits[dark])
            ? `Saving removes the dark logo. ${
                hasFile(light, files, stored.files)
                  ? 'The logo below is then used in light and dark themes.'
                  : helperTexts.withoutLogo
              } To keep the dark logo, select Dual.`
            : undefined
        }
        isDisabled={isDisabled}
        onChange={onChooseCard}
      />
      {files.isDual[section] ? (
        <>
          {renderField(light, 'Light logo image', helperTexts.light)}
          {renderField(dark, 'Dark logo image', helperTexts.dark, true)}
        </>
      ) : (
        renderField(light, 'Logo image', helperTexts.single)
      )}
      {renderField(icon, 'Tab icon', helperTexts.icon)}
    </>
  );
};

export default BrandingVisualAssets;
