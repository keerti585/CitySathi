import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import english from "./locales/en.json";
import kannada from "./locales/kn.json";

export const LANGUAGE_STORAGE_KEY = "citysathi.citizen.language";

function getInitialLanguage() {
  try {
    return localStorage.getItem(LANGUAGE_STORAGE_KEY) === "kn"
      ? "kn"
      : "en";
  } catch (error) {
    console.error("Unable to read the citizen language preference:", error);
    return "en";
  }
}

const initialLanguage = getInitialLanguage();

i18next.use(initReactI18next).init({
  resources: {
    en: { translation: english },
    kn: { translation: kannada },
  },
  lng: initialLanguage,
  fallbackLng: "en",
  supportedLngs: ["en", "kn"],
  interpolation: {
    escapeValue: false,
  },
});

function updateDocumentLanguage(language) {
  if (typeof document === "undefined") return;

  document.documentElement.lang = language === "kn" ? "kn" : "en";
  document.title = i18next.t("app.title");

  const description = document.querySelector('meta[name="description"]');
  description?.setAttribute("content", i18next.t("app.description"));
}

i18next.on("languageChanged", updateDocumentLanguage);
updateDocumentLanguage(initialLanguage);

export function changeCitizenLanguage(language) {
  const languageCode =
    language === "Kannada" || language === "kn" ? "kn" : "en";

  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, languageCode);
  } catch (error) {
    console.error("Unable to save the citizen language preference:", error);
  }

  i18next.changeLanguage(languageCode).catch((error) => {
    console.error("Unable to change the citizen application language:", error);
  });
}

export function getCitizenLanguageName() {
  return i18next.language === "kn" ? "Kannada" : "English";
}

const exactEnglishKeys = new Map();
const interpolatedEnglishMessages = [];

function indexEnglishMessages(resource, prefix = "") {
  Object.entries(resource).forEach(([key, value]) => {
    const fullKey = prefix ? `${prefix}.${key}` : key;

    if (typeof value === "string") {
      if (value.includes("{{")) {
        const names = [];
        let cursor = 0;
        let pattern = "^";
        const placeholder = /\{\{(\w+)\}\}/g;
        let match = placeholder.exec(value);

        while (match) {
          pattern += value
            .slice(cursor, match.index)
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          pattern += "(.+?)";
          names.push(match[1]);
          cursor = match.index + match[0].length;
          match = placeholder.exec(value);
        }

        pattern += value
          .slice(cursor)
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        pattern += "$";
        interpolatedEnglishMessages.push({
          key: fullKey,
          names,
          pattern: new RegExp(pattern),
        });
      } else {
        exactEnglishKeys.set(value, fullKey);
      }

      return;
    }

    if (value && typeof value === "object") {
      indexEnglishMessages(value, fullKey);
    }
  });
}

indexEnglishMessages(english);

export function translateKnownMessage(message, translate) {
  if (typeof message !== "string") return message;

  const exactKey = exactEnglishKeys.get(message);
  if (exactKey) return translate(exactKey);

  for (const entry of interpolatedEnglishMessages) {
    const match = message.match(entry.pattern);
    if (!match) continue;

    const values = Object.fromEntries(
      entry.names.map((name, index) => [name, match[index + 1]])
    );
    return translate(entry.key, values);
  }

  return message;
}

export default i18next;
