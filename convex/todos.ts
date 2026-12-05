import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { logActivity } from "./lib/activity";
import { isIsoDay, isItemId, TODO_LIMITS } from "./lib/dailyOps";
import { appError } from "./lib/errors";
import { adminMutation, memberMutation, memberQuery } from "./lib/functions";
import { profileTypeOf } from "./lib/profiles";
import { managedProperties, managesProperties, requireManagedProperty, todayInIndia } from "./lib/propertyAccess";

/**
 * Daily to-dos: one list per property, answered Yes or No each day (India
 * date), with a short note when the answer is No. Only master admins
 * change the lists; the property's wardens/managers (one or several) and
 * admins answer them. Answers can only be given for today; earlier days
 * are read-only.
 */

type ReadCtx = Pick<QueryCtx, "db">;

async function listOf(ctx: ReadCtx, propertyId: Id<"properties">) {
  return await ctx.db
    .query("todoLists")
    .withIndex("by_property", (q) => q.eq("propertyId", propertyId))
    .unique();
}

async function answerOf(ctx: ReadCtx, propertyId: Id<"properties">, date: string, itemId: string) {
  return await ctx.db
    .query("todoAnswers")
    .withIndex("by_property_date_item", (q) => q.eq("propertyId", propertyId).eq("date", date).eq("itemId", itemId))
    .unique();
}

/**
 * The to-dos of every property the caller manages, with the answers for
 * `date` (default today). Staff and residents get an empty list.
 */
export const forDay = memberQuery({
  args: { date: v.optional(v.string()) },
  handler: async (ctx, { date: asked }) => {
    const today = todayInIndia();
    const date = asked ?? today;
    if (!isIsoDay(date)) throw appError("INVALID_INPUT", "That date isn't valid.");
    const canEditLists = profileTypeOf(ctx.member.user) === "admin";
    if (!managesProperties(ctx.member)) return { date, today, canEditLists, properties: [] };
    const properties = (await managedProperties(ctx, ctx.member)).sort((a, b) => a.name.localeCompare(b.name));
    const names = new Map<Id<"users">, string>();
    const nameOf = async (id: Id<"users">) => {
      if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "Someone");
      return names.get(id)!;
    };
    const rows = [];
    for (const property of properties) {
      const list = await listOf(ctx, property._id);
      const items = [];
      for (const item of list?.items ?? []) {
        const answer = await answerOf(ctx, property._id, date, item.id);
        items.push({
          id: item.id,
          text: item.text,
          answer: answer && {
            done: answer.done,
            note: answer.note ?? null,
            byName: await nameOf(answer.answeredBy),
            at: answer.answeredAt,
          },
        });
      }
      rows.push({ propertyId: property._id, name: property.name, items });
    }
    return { date, today, canEditLists, properties: rows };
  },
});

/**
 * Replaces a property's list. Items keep their id when renamed or moved;
 * new items get a new id. Removing an item keeps its past answers.
 */
export const saveList = adminMutation({
  args: {
    propertyId: v.id("properties"),
    items: v.array(v.object({ id: v.optional(v.string()), text: v.string() })),
  },
  handler: async (ctx, { propertyId, items: raw }) => {
    const property = await requireManagedProperty(ctx, ctx.admin, propertyId);
    if (raw.length > TODO_LIMITS.items) throw appError("INVALID_INPUT", `At most ${TODO_LIMITS.items} to-dos.`);
    const existing = await listOf(ctx, propertyId);
    const known = new Set((existing?.items ?? []).map((i) => i.id));
    const used = new Set<string>();
    const items: Doc<"todoLists">["items"] = [];
    for (const item of raw) {
      const text = item.text.trim().replace(/\s+/g, " ");
      if (text.length === 0) throw appError("INVALID_INPUT", "A to-do can't be empty.");
      if (text.length > TODO_LIMITS.text) throw appError("INVALID_INPUT", `To-dos can be at most ${TODO_LIMITS.text} characters.`);
      let id = item.id;
      if (id === undefined || !known.has(id) || used.has(id)) {
        do id = Math.random().toString(36).slice(2, 10);
        while (used.has(id) || known.has(id));
      }
      if (!isItemId(id)) throw appError("INVALID_INPUT", "A to-do has an invalid id.");
      used.add(id);
      items.push({ id, text });
    }
    const row = { items, updatedAt: Date.now(), updatedBy: ctx.admin.userId };
    if (existing === null) await ctx.db.insert("todoLists", { propertyId, ...row });
    else await ctx.db.patch(existing._id, row);
    await logActivity(ctx, {
      type: "todo_list_changed",
      actor: ctx.admin.user,
      detail: `${property.name}: ${items.length} ${items.length === 1 ? "to-do" : "to-dos"}`,
    });
    return null;
  },
});

/**
 * Answers one of today's to-dos: done (Yes) or not (No, optionally with a
 * note). `done: null` clears the answer.
 */
export const answer = memberMutation({
  args: {
    propertyId: v.id("properties"),
    itemId: v.string(),
    done: v.union(v.boolean(), v.null()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { propertyId, itemId, done, note: rawNote }) => {
    await requireManagedProperty(ctx, ctx.member, propertyId);
    const list = await listOf(ctx, propertyId);
    if (!list?.items.some((i) => i.id === itemId)) throw appError("NOT_FOUND", "That to-do isn't on the list any more.");
    const date = todayInIndia();
    const existing = await answerOf(ctx, propertyId, date, itemId);
    if (done === null) {
      if (existing !== null) await ctx.db.delete(existing._id);
      return null;
    }
    const note = done ? undefined : rawNote?.trim() || undefined;
    if (note !== undefined && note.length > TODO_LIMITS.note)
      throw appError("INVALID_INPUT", `Notes can be at most ${TODO_LIMITS.note} characters.`);
    const row = { done, note, answeredBy: ctx.member.userId, answeredAt: Date.now() };
    if (existing === null) await ctx.db.insert("todoAnswers", { propertyId, date, itemId, ...row });
    else await ctx.db.patch(existing._id, row);
    return null;
  },
});
