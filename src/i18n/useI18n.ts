import { usePhotoStore } from "../store/usePhotoStore";
import {
  normalizeUiLanguage,
  translate,
  type I18nKey,
  type UiLanguage,
} from "./index";

export function useI18n() {
  const lang: UiLanguage = normalizeUiLanguage(
    usePhotoStore((s) => s.settings.uiLanguage),
  );
  const isEn = lang === "en";
  const t = (key: I18nKey, params?: Record<string, string | number>) =>
    translate(lang, key, params);
  const l = (zh: string, en: string) => (isEn ? en : zh);
  return { lang, isEn, t, l };
}
