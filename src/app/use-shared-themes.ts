import { useEffect, useState } from "react";
import { LiveThemes, type ThemeFileData } from "../core/shared-themes.js";
import type { Vault } from "../core/vault.js";

/**
 * The theme files of the vault's shared area, kept up to date; undefined until they are read (or while there
 * is no vault yet), so koi-ui keeps the themes it used last time until then.
 */
export function useSharedThemes(vault: Vault | undefined): ThemeFileData[] | undefined {
  const [themes, setThemes] = useState<ThemeFileData[]>();
  useEffect(() => {
    if (!vault) return;
    const live = new LiveThemes(vault.shared());
    const stopListening = live.subscribe(() => setThemes(live.getSnapshot().themes));
    live.start().then(
      () => setThemes(live.getSnapshot().themes),
      () => {}, // themes that can't be read leave the cached ones
    );
    return () => {
      stopListening();
      live.stop();
      setThemes(undefined);
    };
  }, [vault]);
  return themes;
}
