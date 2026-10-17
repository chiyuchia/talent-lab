import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import { candidatesEnglish } from "./candidates-en";
import { commonEnglish } from "./common-en";
import { jobsEnglish } from "./jobs-en";
import { jobPlaceholderEnglish } from "./jobs-placeholders-en";
import { jobsWorkspaceEnglish } from "./jobs-workspace-en";
import { resumeEnglish } from "./resume-en";

const english = {
  ...commonEnglish,
  ...candidatesEnglish,
  ...resumeEnglish,
  ...jobsEnglish,
  ...jobPlaceholderEnglish,
  ...jobsWorkspaceEnglish,
};

const chinese = Object.fromEntries(
  Object.keys(english).map((key) => [key, key]),
);

export type AppLanguage = "en" | "zh";

const LANGUAGE_STORAGE_KEY = "talent-lab-language";

export function detectBrowserLanguage(): AppLanguage {
  if (typeof navigator === "undefined") return "en";
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function getInitialLanguage(): AppLanguage {
  try {
    const storedLanguage = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (storedLanguage === "en" || storedLanguage === "zh") return storedLanguage;
  } catch {
    // Browser storage can be unavailable in private or restricted contexts.
  }
  return detectBrowserLanguage();
}

function updateDocumentLanguage(language: AppLanguage) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
}

void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  supportedLngs: ["en", "zh"],
  resources: {
    en: { translation: english },
    zh: { translation: chinese },
  },
  interpolation: { escapeValue: false },
  keySeparator: false,
  nsSeparator: false,
});

export function hydrateAppLanguage() {
  const language = getInitialLanguage();
  updateDocumentLanguage(language);
  void i18n.changeLanguage(language);
}

export function setAppLanguage(language: AppLanguage) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Language changes still apply when browser storage is unavailable.
  }
  updateDocumentLanguage(language);
  void i18n.changeLanguage(language);
}

export default i18n;
