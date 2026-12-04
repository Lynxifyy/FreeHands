import { useEffect, useState } from "react";
import { Cpu } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BrandButton } from "#/components/features/settings/brand-button";
import { I18nKey } from "#/i18n/declaration";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import {
  getOnDeviceHostBridge,
  isOnDeviceHostSupported,
} from "#/utils/on-device-host";

/** Reopens the Android native agent after onboarding has been completed. */
export function AndroidOnDeviceSection() {
  const { t } = useTranslation("openhands");
  const [budgetMb, setBudgetMb] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!isOnDeviceHostSupported()) return undefined;
    let active = true;
    void getOnDeviceHostBridge()
      ?.getMemoryBudgetMb()
      .then((value) => {
        if (active) setBudgetMb(value);
      })
      .catch(() => {
        // The budget is informational; opening the agent still works.
      });
    return () => {
      active = false;
    };
  }, []);

  if (!isOnDeviceHostSupported()) return null;

  const handleStart = async () => {
    const bridge = getOnDeviceHostBridge();
    if (!bridge) return;
    setStarting(true);
    try {
      await bridge.start();
    } catch (error) {
      displayErrorToast(
        t(I18nKey.ONBOARDING$ON_DEVICE_START_FAILED, {
          message:
            error instanceof Error ? error.message : t(I18nKey.ERROR$GENERIC),
        }),
      );
    } finally {
      setStarting(false);
    }
  };

  return (
    <section
      data-testid="android-on-device-section"
      className="mt-2 flex flex-col gap-2 rounded-md border border-border bg-base-secondary px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <Cpu className="size-4 shrink-0 text-contrast" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-contrast">
          {t(I18nKey.ONBOARDING$ON_DEVICE_TITLE)}
        </span>
      </div>
      <p className="text-xs leading-5 text-muted">
        {t(I18nKey.ONBOARDING$ON_DEVICE_DESCRIPTION, {
          budget: budgetMb ?? "200–900",
        })}
      </p>
      <BrandButton
        type="button"
        variant="secondary"
        isDisabled={starting}
        onClick={() => void handleStart()}
        testId="android-on-device-open"
        className="w-fit"
      >
        {starting
          ? t(I18nKey.ONBOARDING$ON_DEVICE_STARTING)
          : t(I18nKey.ONBOARDING$ON_DEVICE_START)}
      </BrandButton>
    </section>
  );
}
