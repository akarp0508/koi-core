// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { z } from "zod";
import { createBareKoiApp, series } from "../src/internals";
import { testApp } from "../src/testing/index";

const app = createBareKoiApp({
  name: "stocks",
  collections: { prices: series(z.object({ at: z.string(), close: z.number() }), { key: "at" }) },
  tools: { prices: "write" },
});

const setUp = () => testApp(app);
let t: Awaited<ReturnType<typeof setUp>>;
beforeEach(async () => {
  t = await setUp();
});
afterEach(cleanup);

function Chart({ last }: { last?: number }) {
  const { points, loading } = app.useSeries("prices", "AAPL", { last });
  const names = app.useSeriesNames("prices");
  if (loading) return <p>Loading…</p>;
  return (
    <>
      <p>Series: {names.join(", ")}</p>
      <p>Closes: {points.map((point) => point.close).join(", ")}</p>
    </>
  );
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

test("useSeries reads the series when the screen asks for it, keeps it live and gives the range", async () => {
  await t.series("prices").add("AAPL", [{ at: "2026-12-20", close: 1 }, { at: "2026-12-21", close: 2 }, { at: "2026-12-22", close: 3 }]);
  render(<Chart last={2} />, { wrapper: t.Wrapper });
  await settle();
  expect(screen.getByText("Closes: 2, 3")).toBeTruthy();
  await act(() => t.series("prices").add("AAPL", [{ at: "2026-12-23", close: 4 }]));
  expect(screen.getByText("Closes: 3, 4")).toBeTruthy();
  expect(screen.getByText("Series: AAPL")).toBeTruthy();
});

test("agents get the series, a range of points (at most 500) and, with write, add and remove", async () => {
  expect(t.tools.tools.map((tool) => tool.name).sort()).toEqual(["prices_add", "prices_points", "prices_remove", "prices_series", "undo_last"]);
  const points = Array.from({ length: 600 }, (_, day) => ({ at: `d${String(day).padStart(3, "0")}`, close: day }));
  await t.series("prices").add("AAPL", points);
  expect(await t.tools.run("prices_series", {})).toEqual([{ series: "AAPL", points: 600, first: "d000", last: "d599" }]);
  const range = (await t.tools.run("prices_points", { series: "AAPL", from: "d010", to: "d012" })) as { total: number; points: unknown[] };
  expect(range).toEqual({ series: "AAPL", total: 3, points: [{ at: "d010", close: 10 }, { at: "d011", close: 11 }, { at: "d012", close: 12 }] });
  const all = (await t.tools.run("prices_points", { series: "AAPL" })) as { total: number; points: { at: string }[] };
  expect([all.total, all.points.length, all.points[0].at]).toEqual([600, 500, "d100"]);
});

test("an agent's add asks first and can be undone; a point changed since is kept", async () => {
  await t.series("prices").add("AAPL", [{ at: "2026-12-21", close: 1 }]);
  const call = t.tools.call("prices_add", { series: "AAPL", points: [{ at: "2026-12-21", close: 9 }, { at: "2026-12-22", close: 2 }] });
  expect((await t.approvals.approveNext()).summary).toBe('Add 2 points to "prices" AAPL');
  expect((await call).ok).toBe(true);

  await t.series("prices").add("AAPL", [{ at: "2026-12-22", close: 5 }]); // the user changes one again
  const result = await t.undo.undo(t.undo.newest()!.id);
  expect(result).toEqual({ undone: 1, kept: ['the point "2026-12-22" of "prices" AAPL was changed since, kept'] });
  expect(t.series("prices").snapshot("AAPL").points).toEqual([{ at: "2026-12-21", close: 1 }, { at: "2026-12-22", close: 5 }]);
});

test("undoing an agent's remove puts the points back", async () => {
  await t.series("prices").add("AAPL", [{ at: "2026-12-21", close: 1 }]);
  const call = t.tools.call("prices_remove", { series: "AAPL", keys: ["2026-12-21"] });
  await t.approvals.approveNext();
  await call;
  expect(t.series("prices").snapshot("AAPL").points).toEqual([]);
  await t.undo.undo(t.undo.newest()!.id);
  expect(t.series("prices").snapshot("AAPL").points).toEqual([{ at: "2026-12-21", close: 1 }]);
});
