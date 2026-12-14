/**
 * Daily to-dos and housekeeping: rules shared by the backend (convex/todos.ts,
 * convex/housekeeping.ts) and the website.
 *
 * Both are kept per property and per day (India time). Master admins and the
 * property's wardens/managers can see and change them.
 */

/** Sub-tasks in total (across categories), categories, and lengths. */
export const TODO_LIMITS = { items: 100, categories: 20, text: 120, categoryName: 60, note: 200 };

/** The name given to items saved before categories existed. */
export const DEFAULT_CATEGORY_NAME = "General";

export const HOUSEKEEPING_CATEGORIES = ["sweep", "mop", "washroom", "dusting", "deep"] as const;
export type HousekeepingCategory = (typeof HOUSEKEEPING_CATEGORIES)[number];
export const HOUSEKEEPING_LABELS: Record<HousekeepingCategory, string> = {
  sweep: "Sweep",
  mop: "Mop",
  washroom: "Washroom",
  dusting: "Dusting",
  deep: "Deep cleaning",
};

export const AREA_LIMITS = { areas: 40, name: 40 };

/** Common areas a property starts with, until someone edits the list. */
export const DEFAULT_AREAS = [
  { id: "corridor", name: "Corridor" },
  { id: "kitchen", name: "Kitchen" },
  { id: "common-washroom", name: "Common washroom" },
  { id: "stairs", name: "Stairs" },
];

/** A housekeeping place: a room ("room:203") or a common area ("area:kitchen"). */
export const roomPlace = (roomNo: string) => `room:${roomNo}`;
export const areaPlace = (areaId: string) => `area:${areaId}`;

export const isIsoDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** A list item or area id: short letters, digits and dashes. */
export const isItemId = (s: string) => /^[a-z0-9][a-z0-9-]{0,40}$/.test(s);

/** Longest span the to-do history shows at once, in days. */
export const HISTORY_MAX_DAYS = 31;

/** Every day from `from` to `to`, both included (ISO dates). */
export function daysFrom(from: string, to: string): string[] {
  const days: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t <= end; t += 86_400_000)
    days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}
