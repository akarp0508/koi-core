import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { VaultSetup, type VaultPlatform } from "../core/vault-setup.js";

/**
 * The start-up flow for a component: the current step (see VaultStep) plus the actions
 * to call from its screens. `platform` must stay the same between renders.
 */
export function useVaultSetup(platform: VaultPlatform) {
  const [setup] = useState(() => new VaultSetup(platform));
  useEffect(() => {
    void setup.start();
  }, [setup]);
  const state = useSyncExternalStore(
    (onChange) => setup.subscribe(onChange),
    () => setup.getSnapshot(),
  );
  const actions = useMemo(
    () => ({
      choose: () => setup.choose(),
      tryAgain: () => setup.tryAgain(),
      confirmSetup: () => setup.confirmSetup(),
      setUpAgain: () => setup.setUpAgain(),
      cancel: () => setup.cancel(),
      changeFolder: () => setup.changeFolder(),
    }),
    [setup],
  );
  return { ...state, ...actions };
}
