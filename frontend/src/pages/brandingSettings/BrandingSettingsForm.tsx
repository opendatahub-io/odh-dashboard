import * as React from 'react';
import { Content, Form } from '@patternfly/react-core';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { useAppContext } from '#~/app/AppContext';
import { OdhAboutText, RhoaiAboutText } from '#~/app/AboutDialog';
import NavigationBlockerModal from '#~/components/NavigationBlockerModal';
import {
  getBrandingSettings,
  resetBrandingSettings,
  saveBrandingSettings,
} from '#~/services/brandingSettingsService';
import { PRODUCT_IDENTITY_NAME } from '#~/utilities/const';
import { useBrowserUnloadBlocker } from '#~/utilities/useBrowserUnloadBlocker';
import useNotification from '#~/utilities/useNotification';
import BrandingSection from './BrandingSection';
import BrandingSettingsFooter from './BrandingSettingsFooter';
import BrandingTextFormGroup from './BrandingTextFormGroup';
import BrandingVisualAssets from './BrandingVisualAssets';
import ResetBrandingModal from './ResetBrandingModal';
import {
  BRANDING_ABOUT_MAX_LENGTH,
  BRANDING_LOAD_ERROR_TITLE,
  BRANDING_PAGE_DESCRIPTION,
  BRANDING_PAGE_TITLE,
  BRANDING_SUMMARY_ID,
  BRANDING_TITLE_ID,
} from './const';
import { getFileChanges, getFileLabel, getShownChoices, hasFile } from './fileUtils';
import useBrandingFiles from './hooks/useBrandingFiles';
import type {
  BrandingRefusal,
  BrandingSectionId,
  BrandingSettings,
  BrandingSlot,
  BrandingTextField,
} from './types';
import {
  buildBrandingFormData,
  formatCount,
  getAboutTextLength,
  getBrandingFieldId,
  getBrandingFormValues,
  getPortalNamePlaceholder,
  hasStoredBranding,
  isBrandingFormDirty,
  toBrandingRefusal,
  validateBrandingForm,
  withLabel,
} from './utils';

type BrandingSettingsFormProps = {
  loadedSettings: BrandingSettings;
};

const BrandingSettingsForm: React.FC<BrandingSettingsFormProps> = ({ loadedSettings }) => {
  const notification = useNotification();
  const { isRHOAI } = useAppContext();
  const [stored, setStored] = React.useState(loadedSettings);
  const [values, setValues] = React.useState(() => getBrandingFormValues(loadedSettings));
  const { files, chooseCard, chooseFile, removeFile, resetFiles } = useBrandingFiles(stored.files);
  const [pending, setPending] = React.useState<'save' | 'load'>();
  const [refusal, setRefusal] = React.useState<BrandingRefusal & { title: string }>();
  const [reloadError, setReloadError] = React.useState<Error>();
  const [isResetOpen, setIsResetOpen] = React.useState(false);
  // An object, so that the same element can be asked to take focus twice.
  const [focusTarget, setFocusTarget] = React.useState<{ id: string }>();
  // The disabled button stops a second click only after a render.
  const isPendingRef = React.useRef(false);

  React.useEffect(() => {
    if (focusTarget) {
      document.getElementById(focusTarget.id)?.focus();
    }
  }, [focusTarget]);

  const fileChanges = getFileChanges(files, stored.files);
  const fileChoices = getShownChoices(files);
  const clientErrors: Partial<Record<BrandingTextField | BrandingSlot, string>> =
    validateBrandingForm(values);
  fileChoices.forEach(({ slot, problem }) => {
    if (problem) {
      clientErrors[slot] = withLabel(getFileLabel(slot, files), problem);
    }
  });
  const errors = {
    ...(refusal?.field ? { [refusal.field]: refusal.message } : {}),
    ...clientErrors,
  };
  // The reload error follows a reset that worked: no form is shown, and its edits are gone.
  const isDirty =
    !reloadError &&
    (isBrandingFormDirty(values, stored) ||
      fileChanges.uploads.length > 0 ||
      fileChanges.removes.length > 0);

  useBrowserUnloadBlocker(isDirty);

  const showSettings = (settings: BrandingSettings, shouldKeepCards = false) => {
    setStored(settings);
    resetFiles(settings.files, shouldKeepCards);
    setValues(getBrandingFormValues(settings));
    setRefusal(undefined);
  };

  const showRefusal = (title: string, newRefusal: BrandingRefusal) => {
    setRefusal({ title, ...newRefusal });
    setFocusTarget({
      id: newRefusal.field ? getBrandingFieldId(newRefusal.field) : BRANDING_SUMMARY_ID,
    });
  };

  const confirmSuccess = (title: string) => {
    setFocusTarget({ id: BRANDING_TITLE_ID });
    notification.success(title, 'Every open page shows the change after a reload.');
  };

  const onSave = async () => {
    if (isPendingRef.current) {
      return;
    }
    isPendingRef.current = true;
    setPending('save');
    setRefusal(undefined);
    try {
      showSettings(
        await saveBrandingSettings(
          buildBrandingFormData(values, fileChanges),
          stored.resourceVersion,
        ),
        true,
      );
      confirmSuccess('Branding settings saved');
    } catch (e) {
      showRefusal(
        'The branding settings were not saved',
        toBrandingRefusal(e, (slot) => getFileLabel(slot, files)),
      );
    }
    isPendingRef.current = false;
    setPending(undefined);
  };

  const onDiscard = () => {
    setValues(getBrandingFormValues(stored));
    resetFiles(stored.files);
    setRefusal(undefined);
    setFocusTarget({ id: BRANDING_TITLE_ID });
  };

  const onLoadStored = async () => {
    if (isPendingRef.current) {
      return;
    }
    isPendingRef.current = true;
    setIsResetOpen(false);
    setPending('load');
    try {
      showSettings(await getBrandingSettings());
      setFocusTarget({ id: getBrandingFieldId('productName') });
    } catch (e) {
      showRefusal('The stored values could not be loaded', {
        message: toBrandingRefusal(e).message,
        isConflict: true,
      });
    }
    isPendingRef.current = false;
    setPending(undefined);
  };

  const onConfirmReset = async () => {
    await resetBrandingSettings(stored.resourceVersion);
    // The answer has no body, and the next save needs the new version.
    try {
      showSettings(await getBrandingSettings());
    } catch (e) {
      setReloadError(new Error(toBrandingRefusal(e).message));
    }
    setIsResetOpen(false);
    confirmSuccess('Default branding restored');
  };

  const clearRefusal = (field: BrandingTextField | BrandingSlot) =>
    setRefusal((prev) => (prev?.field === field ? undefined : prev));

  const renderField = (
    field: BrandingTextField,
    props: Pick<
      React.ComponentProps<typeof BrandingTextFormGroup>,
      'helperText' | 'placeholder' | 'isMultiline'
    >,
  ) => (
    <BrandingTextFormGroup
      field={field}
      value={values[field]}
      onChange={(value) => {
        setValues((prev) => ({ ...prev, [field]: value }));
        clearRefusal(field);
      }}
      error={errors[field]}
      isDisabled={!!pending}
      {...props}
    />
  );

  const renderVisualAssets = (section: BrandingSectionId) => (
    <BrandingVisualAssets
      section={section}
      files={files}
      stored={stored}
      errors={errors}
      isDisabled={!!pending}
      onChooseCard={(isDual) => chooseCard(section, isDual)}
      onChooseFile={(slot, file) => {
        chooseFile(slot, file);
        clearRefusal(slot);
      }}
      onRemoveFile={(slot) => {
        const newFiles = removeFile(slot);
        clearRefusal(slot);
        if (!hasFile(slot, newFiles, stored.files)) {
          // The upload is empty now, which turns off the button that had focus.
          setFocusTarget({ id: getBrandingFieldId(slot) });
        }
      }}
    />
  );

  return (
    <ApplicationsPage
      title={
        <span id={BRANDING_TITLE_ID} tabIndex={-1} data-testid={BRANDING_TITLE_ID}>
          {BRANDING_PAGE_TITLE}
        </span>
      }
      description={BRANDING_PAGE_DESCRIPTION}
      loaded
      empty={false}
      loadError={reloadError}
      errorMessage={BRANDING_LOAD_ERROR_TITLE}
      provideChildrenPadding
      footer={
        <BrandingSettingsFooter
          summary={refusal?.field ? undefined : refusal}
          isSaving={pending === 'save'}
          isSaveDisabled={
            !!pending ||
            !isDirty ||
            Object.keys(clientErrors).length > 0 ||
            fileChoices.some(({ isChecking }) => isChecking)
          }
          isDiscardDisabled={!!pending || !isDirty}
          isResetDisabled={!!pending || !hasStoredBranding(stored)}
          onSave={onSave}
          onDiscard={onDiscard}
          onReset={() => setIsResetOpen(true)}
          onLoadStored={onLoadStored}
        />
      }
    >
      <Form
        maxWidth="750px"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <BrandingSection
          id="dashboard"
          title="Dashboard"
          helpContent="These settings change how this dashboard looks for all users: the browser tab, the masthead logo, and the About dialog. The dashboard is the web page you are using now, while the Models-as-a-Service portal is a separate one with its own settings below."
          visualAssets={renderVisualAssets('dashboard')}
        >
          {renderField('productName', {
            helperText: 'Used as the browser tab title, in the About dialog, and in page texts.',
            placeholder: PRODUCT_IDENTITY_NAME,
          })}
          {renderField('aboutText', {
            helperText: `Plain text, shown in the About dialog. ${formatCount(
              getAboutTextLength(values.aboutText),
            )} / ${formatCount(BRANDING_ABOUT_MAX_LENGTH)} characters`,
            placeholder: isRHOAI ? RhoaiAboutText : OdhAboutText,
            isMultiline: true,
          })}
        </BrandingSection>
        <BrandingSection
          id="portal"
          title="Models-as-a-Service portal"
          description="The portal inherits any values defined for the dashboard unless specified below."
          helpContent={
            <>
              <Content component="p">
                The portal is a separate web page where users work with the models that are offered
                as a service.
              </Content>
              <Content component="p">Ask your platform administrator for its address.</Content>
              <Content component="p">The portal does not show the About text.</Content>
            </>
          }
          visualAssets={renderVisualAssets('portal')}
        >
          {renderField('portalName', {
            helperText: 'The portal uses the product name when this is empty.',
            placeholder: getPortalNamePlaceholder(values),
          })}
        </BrandingSection>
      </Form>
      {isResetOpen ? (
        <ResetBrandingModal
          hasUnsavedChanges={isDirty}
          onConfirm={onConfirmReset}
          onClose={() => setIsResetOpen(false)}
          onLoadStored={onLoadStored}
        />
      ) : null}
      <NavigationBlockerModal hasUnsavedChanges={isDirty} />
    </ApplicationsPage>
  );
};

export default BrandingSettingsForm;
