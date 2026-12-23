// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { testApp } from "koi-core/testing";
import { expect, test } from "vitest";
import { App } from "./App";
import { app } from "./data";

// An example test: the app's real data and shell in an in-memory vault (see koi-core's README, "Testing an app").
test("adding a note shows it in the list and saves it", async () => {
  const t = await testApp(app);
  render(<App />, { wrapper: t.Wrapper });
  fireEvent.change(screen.getByLabelText("New note"), { target: { value: "Buy milk" } });
  await act(async () => fireEvent.click(screen.getByText("Add")));
  expect(screen.getByLabelText("Buy milk")).toBeTruthy();
  expect(t.records("notes").getSnapshot().records.map((note) => note.text)).toEqual(["Buy milk"]);
});
