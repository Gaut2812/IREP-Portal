"use client";

import React, { createContext, useCallback, useContext, useEffect } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/AuthContext";
import en from "@/locales/en.json";
import ta from "@/locales/ta.json";
import { API_BASE } from "@/lib/api";

type Language = "en" | "ta";

interface LanguageContextType {
  language: Language;
  canUseTamil: boolean;
  setLanguage: (lang: Language, sync?: boolean) => void;
  toggleLanguage: () => void;
  t: (key: string) => string;
}

const translations: Record<Language, any> = { en, ta };

const LanguageContext = createContext<LanguageContextType>({
  language: "en",
  canUseTamil: false,
  setLanguage: () => {},
  toggleLanguage: () => {},
  t: (key: string) => key,
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, updateLanguagePreference } = useAuth();
  const pathname = usePathname();
  // Only the signed-in parent workspace may use Tamil, never the public sign-in pages.
  const canUseTamil = user?.role === "parent" && (pathname === "/parent" || pathname?.startsWith("/parent/") === true);
  const language: Language = canUseTamil && user?.language_pref === "ta" ? "ta" : "en";

  const setLanguage = (lang: Language, sync: boolean = true) => {
    if (!canUseTamil) return;
    updateLanguagePreference(lang);
    // signed-in users keep their choice across devices (PUT /auth/me/language)
    const token = localStorage.getItem("irep_token");
    if (sync && token && !token.startsWith("mock")) {
      fetch(`${API_BASE}/auth/me/language`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ language: lang }),
      }).catch(() => { /* offline: local choice still applies */ });
    }
  };

  // lets CSS (html:lang(ta)) give Tamil text more line height
  useEffect(() => { document.documentElement.lang = language; }, [language]);

  const toggleLanguage = () => {
    const next = language === "en" ? "ta" : "en";
    setLanguage(next);
  };

  // Stable while the language is unchanged: pages list `t` in effect dependencies, so a new function on every
  // provider render (e.g. when the signed-in user loads) made them fetch their data again.
  const t = useCallback((path: string): string => {
    const keys = path.split(".");
    let current = translations[language];
    for (const k of keys) {
      if (current && typeof current === "object" && k in current) {
        current = current[k];
      } else {
        // Fallback to English
        let fallback = translations["en"];
        for (const fk of keys) {
          if (fallback && typeof fallback === "object" && fk in fallback) {
            fallback = fallback[fk];
          } else {
            return path;
          }
        }
        return typeof fallback === "string" ? fallback : path;
      }
    }
    return typeof current === "string" ? current : path;
  }, [language]);

  return (
    <LanguageContext.Provider value={{ language, canUseTamil, setLanguage, toggleLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => useContext(LanguageContext);

