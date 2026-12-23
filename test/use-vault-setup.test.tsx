// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { InMemoryFileSystem, setUpVault, useVaultSetup, type VaultPlatform } from "../src/internals";

function platformWith(folders: Record<string, InMemoryFileSystem>, pick: string | null): VaultPlatform {
  const config = new InMemoryFileSystem();
  return {
    pickFolder: async () => pick,
    openFolder: (saved) => folders[saved],
    configFileSystem: async () => config,
    describeFolder: (saved) => saved,
    deviceName: async () => "test",
  };
}

test("walks through the steps and gives the actions", async () => {
  const folders = { mine: new InMemoryFileSystem() };
  const platform = platformWith(folders, "mine");
  const { result } = renderHook(() => useVaultSetup(platform));
  await waitFor(() => expect(result.current.step).toBe("choose"));

  await act(() => result.current.choose());
  expect(result.current.step).toBe("confirm-setup");

  await act(() => result.current.confirmSetup());
  expect(result.current.step).toBe("ready");
  if (result.current.step === "ready") expect(result.current.vault).toBeDefined();
});

test("an already set up folder that is remembered goes straight to ready", async () => {
  const mine = new InMemoryFileSystem();
  await setUpVault(mine);
  const platform = platformWith({ mine }, "mine");
  const first = renderHook(() => useVaultSetup(platform));
  await waitFor(() => expect(first.result.current.step).toBe("choose"));
  await act(() => first.result.current.choose());
  expect(first.result.current.step).toBe("ready");
  first.unmount();

  const second = renderHook(() => useVaultSetup(platform)); // same config: it was remembered
  await waitFor(() => expect(second.result.current.step).toBe("ready"));
});
