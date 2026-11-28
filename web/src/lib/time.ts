import { TZDate, tz } from "@date-fns/tz";
import { addDays, format, startOfDay } from "date-fns";

/** Crumb shops all use this timezone (enforced by the database). */
export const SHOP_TIMEZONE = "America/Toronto";

export type LocalDay = {
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  /** Monday, Tuesday, ... */
  weekday: string;
  /** Local midnight that starts the day, as a UTC instant. */
  start: Date;
  /** Local midnight that ends the day (exclusive). 23 or 25 hours after start on DST days. */
  end: Date;
};

/** The local calendar day containing `at`. */
export function localDay(at: Date = new Date(), timeZone: string = SHOP_TIMEZONE): LocalDay {
  const zone = tz(timeZone);
  const start = startOfDay(at, { in: zone });
  const end = addDays(start, 1, { in: zone });
  return {
    date: format(start, "yyyy-MM-dd", { in: zone }),
    weekday: format(start, "EEEE", { in: zone }),
    start: new Date(start.getTime()),
    end: new Date(end.getTime()),
  };
}

/** The last `n` local days ending with today (oldest first). */
export function lastLocalDays(n: number, now: Date = new Date(), timeZone: string = SHOP_TIMEZONE): LocalDay[] {
  const zone = tz(timeZone);
  const today = startOfDay(now, { in: zone });
  const days: LocalDay[] = [];
  for (let i = n - 1; i >= 0; i--) {
    days.push(localDay(addDays(today, -i, { in: zone }), timeZone));
  }
  return days;
}

/** YYYY-MM-DD of an instant in the shop's timezone. */
export function localDateKey(at: Date | string, timeZone: string = SHOP_TIMEZONE): string {
  return format(new TZDate(new Date(at).getTime(), timeZone), "yyyy-MM-dd");
}

/** A UTC instant for a local wall-clock time, e.g. (2026-11-23, 18, 30) in Toronto. */
export function localDateTime(dayStart: Date, hours: number, minutes: number, timeZone: string = SHOP_TIMEZONE): Date {
  const local = new TZDate(dayStart.getTime(), timeZone);
  local.setHours(hours, minutes, 0, 0);
  return new Date(local.getTime());
}

/**
 * Whole days between two instants (floor), never negative: the database clock
 * can be slightly ahead of the server's, so "just now" must not become -1.
 */
export function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}
