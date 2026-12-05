import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { logActivity } from "./lib/activity";
import {
  AREA_LIMITS,
  areaPlace,
  DEFAULT_AREAS,
  isIsoDay,
  isItemId,
  roomPlace,
} from "./lib/dailyOps";
import { byRoomNo } from "./lib/bedBoard";
import { appError } from "./lib/errors";
import { memberMutation, memberQuery } from "./lib/functions";
import { dayBefore, requireManagedProperty, todayInIndia } from "./lib/propertyAccess";
import { vHousekeepingCategory } from "./lib/validators";

/**
 * Housekeeping: which rooms (from the property's bed board) and common areas
 * were swept, mopped, had the washroom cleaned, dusted or deep-cleaned, day
 * by day (India date). The property's wardens/managers and master admins
 * mark it; today and yesterday can be marked, older days are read-only.
 */

type ReadCtx = Pick<QueryCtx, "db">;

async function areasOf(ctx: ReadCtx, propertyId: Id<"properties">) {
  const row = await ctx.db
    .query("housekeepingAreas")
    .withIndex("by_property", (q) => q.eq("propertyId", propertyId))
    .unique();
  return { row, areas: row?.areas ?? DEFAULT_AREAS };
}

async function boardOf(ctx: ReadCtx, propertyId: Id<"properties">) {
  return await ctx.db
    .query("bedBoards")
    .withIndex("by_property", (q) => q.eq("propertyId", propertyId))
    .unique();
}

/** Every place that can be marked: the board's rooms and the common areas. */
async function placesOf(ctx: ReadCtx, propertyId: Id<"properties">): Promise<Set<string>> {
  const board = await boardOf(ctx, propertyId);
  const { areas } = await areasOf(ctx, propertyId);
  return new Set([...(board?.rooms ?? []).map((r) => roomPlace(r.no)), ...areas.map((a) => areaPlace(a.id))]);
}

/** The rooms (by floor) and common areas of a property. */
export const places = memberQuery({
  args: { propertyId: v.id("properties") },
  handler: async (ctx, { propertyId }) => {
    const property = await requireManagedProperty(ctx, ctx.member, propertyId);
    const board = await boardOf(ctx, propertyId);
    const { areas } = await areasOf(ctx, propertyId);
    const floors = [...(board?.floors ?? [])]
      .sort((a, b) => a.n - b.n)
      .map((f) => ({
        n: f.n,
        name: f.name,
        rooms: board!.rooms
          .filter((r) => r.floor === f.n)
          .sort(byRoomNo)
          .map((r) => ({ no: r.no, type: r.type })),
      }));
    return { propertyName: property.name, hasBoard: board !== null, floors, areas };
  },
});

/** What was done on `date`, who marked it, and when each place was last deep-cleaned (up to that date). */
export const day = memberQuery({
  args: { propertyId: v.id("properties"), date: v.string() },
  handler: async (ctx, { propertyId, date }) => {
    await requireManagedProperty(ctx, ctx.member, propertyId);
    if (!isIsoDay(date)) throw appError("INVALID_INPUT", "That date isn't valid.");
    const today = todayInIndia();
    const marks = await ctx.db
      .query("housekeepingMarks")
      .withIndex("by_property_date_place", (q) => q.eq("propertyId", propertyId).eq("date", date))
      .collect();
    const names = new Map<Id<"users">, string>();
    const out = [];
    for (const m of marks) {
      if (!names.has(m.by)) names.set(m.by, (await ctx.db.get(m.by))?.name ?? "Someone");
      out.push({ place: m.place, category: m.category, byName: names.get(m.by)!, at: m.at });
    }
    const lastDeep: Record<string, string> = {};
    for (const place of await placesOf(ctx, propertyId)) {
      const latest = await ctx.db
        .query("housekeepingMarks")
        .withIndex("by_property_category_place_date", (q) =>
          q.eq("propertyId", propertyId).eq("category", "deep").eq("place", place).lte("date", date),
        )
        .order("desc")
        .first();
      if (latest) lastDeep[place] = latest.date;
    }
    return {
      date,
      today,
      canMark: date === today || date === dayBefore(today),
      marks: out,
      lastDeep,
    };
  },
});

/**
 * Marks (done: true) or unmarks housekeeping for some places and categories
 * on today or yesterday. Used for one tick or a whole row or column.
 */
export const mark = memberMutation({
  args: {
    propertyId: v.id("properties"),
    date: v.string(),
    places: v.array(v.string()),
    categories: v.array(vHousekeepingCategory),
    done: v.boolean(),
  },
  handler: async (ctx, { propertyId, date, places, categories, done }) => {
    await requireManagedProperty(ctx, ctx.member, propertyId);
    const today = todayInIndia();
    if (date !== today && date !== dayBefore(today))
      throw appError("INVALID_INPUT", "Only today and yesterday can be marked.");
    if (places.length * categories.length > 2000) throw appError("INVALID_INPUT", "Too many at once.");
    const known = await placesOf(ctx, propertyId);
    for (const place of places) if (!known.has(place)) throw appError("NOT_FOUND", "That room or area isn't on the list.");
    const now = Date.now();
    for (const place of new Set(places)) {
      for (const category of new Set(categories)) {
        const existing = await ctx.db
          .query("housekeepingMarks")
          .withIndex("by_property_date_place", (q) =>
            q.eq("propertyId", propertyId).eq("date", date).eq("place", place).eq("category", category),
          )
          .unique();
        if (done && existing === null) {
          await ctx.db.insert("housekeepingMarks", { propertyId, date, place, category, by: ctx.member.userId, at: now });
        } else if (!done && existing !== null) {
          await ctx.db.delete(existing._id);
        }
      }
    }
    return null;
  },
});

/** Replaces a property's common areas. Areas keep their id when renamed, so past marks keep matching. */
export const saveAreas = memberMutation({
  args: {
    propertyId: v.id("properties"),
    areas: v.array(v.object({ id: v.optional(v.string()), name: v.string() })),
  },
  handler: async (ctx, { propertyId, areas: raw }) => {
    const property = await requireManagedProperty(ctx, ctx.member, propertyId);
    if (raw.length > AREA_LIMITS.areas) throw appError("INVALID_INPUT", `At most ${AREA_LIMITS.areas} common areas.`);
    const { row, areas: current } = await areasOf(ctx, propertyId);
    const known = new Set(current.map((a) => a.id));
    const used = new Set<string>();
    const names = new Set<string>();
    const areas: Doc<"housekeepingAreas">["areas"] = [];
    for (const area of raw) {
      const name = area.name.trim().replace(/\s+/g, " ");
      if (name.length === 0) throw appError("INVALID_INPUT", "An area needs a name.");
      if (name.length > AREA_LIMITS.name) throw appError("INVALID_INPUT", `Area names can be at most ${AREA_LIMITS.name} characters.`);
      if (names.has(name.toLowerCase())) throw appError("INVALID_INPUT", `${name} is listed twice.`);
      names.add(name.toLowerCase());
      let id = area.id;
      if (id === undefined || !known.has(id) || used.has(id)) {
        do id = Math.random().toString(36).slice(2, 10);
        while (used.has(id) || known.has(id));
      }
      if (!isItemId(id)) throw appError("INVALID_INPUT", "An area has an invalid id.");
      used.add(id);
      areas.push({ id, name });
    }
    const data = { areas, updatedAt: Date.now(), updatedBy: ctx.member.userId };
    if (row === null) await ctx.db.insert("housekeepingAreas", { propertyId, ...data });
    else await ctx.db.patch(row._id, data);
    await logActivity(ctx, {
      type: "housekeeping_areas_changed",
      actor: ctx.member.user,
      detail: `${property.name}: ${areas.map((a) => a.name).join(", ") || "no common areas"}`,
    });
    return null;
  },
});
