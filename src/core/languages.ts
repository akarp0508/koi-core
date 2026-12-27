/**
 * The languages koi apps can be in: one fixed list for every app, so a choice made in one app means the same
 * in all of them. Add a language here when an app gets its texts in it.
 */
export const LANGUAGES = { en: "English", pl: "Polski" } as const;

export type LanguageCode = keyof typeof LANGUAGES;

/**
 * The language an app shows: its own override if set, else the one chosen for all koi apps; English when the
 * app has no texts in that language. `appLanguages` is what the app supports (English always counts).
 */
export function languageToShow(appLanguages: readonly string[], override: string, allApps: string): LanguageCode {
  const wanted = override || allApps;
  return wanted === "en" || appLanguages.includes(wanted) ? (wanted as LanguageCode) : "en";
}
