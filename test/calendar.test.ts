import { expect, test } from "vitest";
import { checkDate, istNow, openSlots } from "../src/agent/calendar.js";

// Friday 25 December 2026, 14:00 in India.
const friday2pm = new Date("2026-12-25T08:30:00Z");

test("the date is India's, even when the server is still on yesterday", () => {
  expect(istNow(new Date("2026-12-25T19:00:00Z"))).toEqual({ date: "2026-12-26", hour: 0 });
});

test("a slot that has started today can't be booked, though the TMS would take it", () => {
  expect(openSlots("2026-12-25", friday2pm)).toEqual(["evening"]);
  expect(checkDate("2026-12-25", "morning", friday2pm)).toEqual({ ok: false, problem: "PAST", suggestion: "2026-12-26" });
  expect(checkDate("2026-12-25", "evening", friday2pm)).toEqual({ ok: true });
});

test("Sunday becomes Monday", () => {
  expect(checkDate("2026-12-27", "evening", friday2pm)).toEqual({
    ok: false, problem: "SUNDAY", suggestion: "2026-12-28",
  });
});

test("past 3 days ahead becomes the last allowed day, skipping a Sunday", () => {
  expect(checkDate("2026-12-31", null, friday2pm)).toEqual({ ok: false, problem: "TOO_FAR", suggestion: "2026-12-28" });
  const thursday = new Date("2026-12-24T08:30:00Z");
  expect(checkDate("2026-12-28", null, thursday)).toEqual({ ok: false, problem: "TOO_FAR", suggestion: "2026-12-26" });
});

test("late at night, today is over", () => {
  expect(checkDate("2026-12-25", null, new Date("2026-12-25T16:00:00Z"))).toMatchObject({ suggestion: "2026-12-26" });
});
