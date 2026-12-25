import type { Slot } from "../tms/types.js";

/** Hour (IST) each slot starts. A slot can be booked for today only before it starts. */
const SLOT_START: Record<Slot, number> = { morning: 9, afternoon: 12, evening: 16 };
export const SLOTS = Object.keys(SLOT_START) as Slot[];
const MAX_DAYS_AHEAD = 3;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export type DateProblem = "SUNDAY" | "TOO_FAR" | "PAST";
export type DateCheck = { ok: true } | { ok: false; problem: DateProblem; suggestion: string };

/** The calendar date and hour in India, whatever timezone the server runs in. */
export function istNow(now: Date): { date: string; hour: number } {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return { date: ist.toISOString().slice(0, 10), hour: ist.getUTCHours() };
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function weekday(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
}

export function openSlots(date: string, now: Date): Slot[] {
  const today = istNow(now);
  if (date < today.date || date > addDays(today.date, MAX_DAYS_AHEAD) || isSunday(date)) return [];
  return date === today.date ? SLOTS.filter((slot) => today.hour < SLOT_START[slot]) : SLOTS;
}

/**
 * Dellivery allows today to 3 days ahead, no Sundays. The TMS also accepts a slot that has
 * already passed today, so that check is ours alone. When a date won't work, we suggest the
 * nearest one that does.
 */
export function checkDate(date: string, slot: Slot | null, now: Date): DateCheck {
  const works = (day: string) => {
    const open = openSlots(day, now);
    return slot ? open.includes(slot) : open.length > 0;
  };
  if (works(date)) return { ok: true };

  const today = istNow(now).date;
  const distance = (day: string) => Math.abs(Date.parse(day) - Date.parse(date));
  const suggestion = Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, i) => addDays(today, i))
    .filter(works)
    // On a tie the later day wins: someone asking for Sunday isn't free on Saturday more often than Monday.
    .sort((a, b) => distance(a) - distance(b) || b.localeCompare(a))[0]!;

  const problem = date > addDays(today, MAX_DAYS_AHEAD) ? "TOO_FAR" : isSunday(date) && date >= today ? "SUNDAY" : "PAST";
  return { ok: false, problem, suggestion };
}

function isSunday(date: string): boolean {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
}
