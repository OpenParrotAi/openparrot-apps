import { t } from '../localization/translate';
export async function copyTextToClipboard(text: string) {
  if ('__TAURI_INTERNALS__' in window) {
    const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
    await writeText(text);
    return;
  }

  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  throw new Error(t("Clipboard access is not available in this environment."));
}
