'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { dictionaries, type Lang, type MsgKey } from './i18n';

type Theme = 'dark' | 'light';

interface Prefs {
  lang: Lang;
  theme: Theme;
  setLang: (l: Lang) => void;
  toggleTheme: () => void;
  t: (key: MsgKey) => string;
  /** Texto inline bilíngue: tr('Olá', 'Hello'). */
  tr: (pt: string, en: string) => string;
  /** Formata centavos como moeda. */
  money: (cents: number) => string;
}

const Ctx = createContext<Prefs | null>(null);

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('pt');
  const [theme, setTheme] = useState<Theme>('dark');

  useEffect(() => {
    setLangState(read('zp_lang', ['pt', 'en'] as const, 'pt'));
    setTheme(read('zp_theme', ['dark', 'light'] as const, 'dark'));
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en';
  }, [theme, lang]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem('zp_lang', l);
    } catch {
      /* armazenamento indisponível */
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((cur) => {
      const next = cur === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('zp_theme', next);
      } catch {
        /* armazenamento indisponível */
      }
      return next;
    });
  }, []);

  const value = useMemo<Prefs>(
    () => ({
      lang,
      theme,
      setLang,
      toggleTheme,
      t: (key) => dictionaries[lang][key],
      tr: (ptText, enText) => (lang === 'pt' ? ptText : enText),
      money: (cents) => new Intl.NumberFormat(lang === 'pt' ? 'pt-BR' : 'en-US', { style: 'currency', currency: 'BRL' }).format(cents / 100),
    }),
    [lang, theme, setLang, toggleTheme],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePrefs(): Prefs {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePrefs fora do PrefsProvider');
  return v;
}
