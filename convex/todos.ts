import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { logActivity } from "./lib/activity";
import { DEFAULT_CATEGORY_NAME, daysFrom, HISTORY_MAX_DAYS, isIsoDay, isItemId, TODO_LIMITS } from "./lib/dailyOps";
import { appError } from "./lib/errors";
import { adminMutation, adminQuery, memberMutation, memberQuery } from "./lib/functions";
import { profileTypeOf } from "./lib/profiles";
import { managedProperties, managesProperties, requireManagedProperty, todayInIndia } from "./lib/propertyAccess";

/**
 * Daily to-dos: one list per property, made of categories (e.g. "Security")
 * that each hold sub-tasks. Each sub-task is answered Yes or No each day
 * (India date), with a short note when the answer is No. Only master admins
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

type Category = NonNullable<Doc<"todoLists">["categories"]>[number];

/** A list's categories; a list saved before categories existed reads as one "General" category. */
function categoriesOf(list: Doc<"todoLists"> | null): Category[] {
  if (list === null) return [];
  if (list.categories !== undefined) return list.categories;
  const items = list.items ?? [];
  return items.length > 0 ? [{ id: "general", name: DEFAULT_CATEGORY_NAME, items }] : [];
}

/** A fresh id that isn't in `taken`. */
function newId(taken: Set<string>): string {
  let id: string;
  do id = Math.random().toString(36).slice(2, 10);
  while (taken.has(id));
  return id;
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
      const categories = [];
      for (const category of categoriesOf(list)) {
        const items = [];
        for (const item of category.items) {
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
        categories.push({ id: category.id, name: category.name, items });
      }
      rows.push({ propertyId: property._id, name: property.name, categories });
    }
    return { date, today, canEditLists, properties: rows };
  },
});

/**
 * Replaces a property's list: categories, each with its sub-tasks.
 * Categories and sub-tasks keep their id when renamed or moved (so today's
 * answers stay with them); new ones get a new id. Removing a sub-task keeps
 * its past answers.
 */
export const saveList = adminMutation({
  args: {
    propertyId: v.id("properties"),
    categories: v.array(
      v.object({
        id: v.optional(v.string()),
        name: v.string(),
        items: v.array(v.object({ id: v.optional(v.string()), text: v.string() })),
      }),
    ),
  },
  handler: async (ctx, { propertyId, categories: raw }) => {
    const property = await requireManagedProperty(ctx, ctx.admin, propertyId);
    if (raw.length > TODO_LIMITS.categories) throw appError("INVALID_INPUT", `At most ${TODO_LIMITS.categories} categories.`);
    const total = raw.reduce((n, c) => n + c.items.length, 0);
    if (total > TODO_LIMITS.items) throw appError("INVALID_INPUT", `At most ${TODO_LIMITS.items} sub-tasks in all.`);
    const existing = await listOf(ctx, propertyId);
    const before = categoriesOf(existing);
    const knownCategories = new Set(before.map((c) => c.id));
    const knownItems = new Set(before.flatMap((c) => c.items.map((i) => i.id)));
    const usedCategories = new Set<string>();
    const usedItems = new Set<string>();
    const names = new Set<string>();
    const categories: Category[] = [];
    for (const category of raw) {
      const name = category.name.trim().replace(/\s+/g, " ");
      if (name.length === 0) throw appError("INVALID_INPUT", "Every category needs a name.");
      if (name.length > TODO_LIMITS.categoryName)
        throw appError("INVALID_INPUT", `Category names can be at most ${TODO_LIMITS.categoryName} characters.`);
      if (names.has(name.toLowerCase())) throw appError("INVALID_INPUT", `There are two categories called ${name}.`);
      names.add(name.toLowerCase());
      let id = category.id;
      if (id === undefined || !knownCategories.has(id) || usedCategories.has(id)) id = newId(new Set([...knownCategories, ...usedCategories]));
      if (!isItemId(id)) throw appError("INVALID_INPUT", "A category has an invalid id.");
      usedCategories.add(id);
      const items: Category["items"] = [];
      for (const item of category.items) {
        const text = item.text.trim().replace(/\s+/g, " ");
        if (text.length === 0) throw appError("INVALID_INPUT", `A sub-task in ${name} is empty.`);
        if (text.length > TODO_LIMITS.text) throw appError("INVALID_INPUT", `Sub-tasks can be at most ${TODO_LIMITS.text} characters.`);
        let itemId = item.id;
        if (itemId === undefined || !knownItems.has(itemId) || usedItems.has(itemId)) itemId = newId(new Set([...knownItems, ...usedItems]));
        if (!isItemId(itemId)) throw appError("INVALID_INPUT", "A sub-task has an invalid id.");
        usedItems.add(itemId);
        items.push({ id: itemId, text });
      }
      categories.push({ id, name, items });
    }
    const row = { categories, items: undefined, updatedAt: Date.now(), updatedBy: ctx.admin.userId };
    if (existing === null) await ctx.db.insert("todoLists", { propertyId, ...row });
    else await ctx.db.patch(existing._id, row);
    await logActivity(ctx, {
      type: "todo_list_changed",
      actor: ctx.admin.user,
      detail: `${property.name}: ${categories.length} ${categories.length === 1 ? "category" : "categories"}, ${total} ${total === 1 ? "sub-task" : "sub-tasks"}`,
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
    const category = categoriesOf(list).find((c) => c.items.some((i) => i.id === itemId));
    const item = category?.items.find((i) => i.id === itemId);
    if (category === undefined || item === undefined) throw appError("NOT_FOUND", "That to-do isn't on the list any more.");
    const date = todayInIndia();
    const existing = await answerOf(ctx, propertyId, date, itemId);
    if (done === null) {
      if (existing !== null) await ctx.db.delete(existing._id);
      return null;
    }
    const note = done ? undefined : rawNote?.trim() || undefined;
    if (note !== undefined && note.length > TODO_LIMITS.note)
      throw appError("INVALID_INPUT", `Notes can be at most ${TODO_LIMITS.note} characters.`);
    const row = { itemText: item.text, categoryName: category.name, done, note, answeredBy: ctx.member.userId, answeredAt: Date.now() };
    if (existing === null) await ctx.db.insert("todoAnswers", { propertyId, date, itemId, ...row });
    else await ctx.db.patch(existing._id, row);
    return null;
  },
});

/**
 * Admins only: one property's answers from `from` to `to` (India dates, at
 * most 31 days). Rows are today's list, category by category; answers to
 * sub-tasks no longer on the list come after, under `removed`. Each row has
 * one cell per day (null when not answered).
 */
export const history = adminQuery({
  args: { propertyId: v.id("properties"), from: v.string(), to: v.string() },
  handler: async (ctx, { propertyId, from, to }) => {
    if (!isIsoDay(from) || !isIsoDay(to)) throw appError("INVALID_INPUT", "Those dates aren't valid.");
    if (from > to) throw appError("INVALID_INPUT", "The start date is after the end date.");
    const days = daysFrom(from, to);
    if (days.length > HISTORY_MAX_DAYS) throw appError("INVALID_INPUT", `Choose at most ${HISTORY_MAX_DAYS} days at a time.`);
    const property = await requireManagedProperty(ctx, ctx.admin, propertyId);
    const answers = await ctx.db
      .query("todoAnswers")
      .withIndex("by_property_date_item", (q) => q.eq("propertyId", propertyId).gte("date", from).lte("date", to))
      .collect();
    const names = new Map<Id<"users">, string>();
    for (const a of answers)
      if (!names.has(a.answeredBy)) names.set(a.answeredBy, (await ctx.db.get(a.answeredBy))?.name ?? "Someone");

    type Cell = { done: boolean; note: string | null; byName: string; at: number } | null;
    const byItem = new Map<string, Doc<"todoAnswers">[]>();
    for (const a of answers) byItem.set(a.itemId, [...(byItem.get(a.itemId) ?? []), a]);
    const cellsOf = (itemId: string): Cell[] => {
      const mine = byItem.get(itemId) ?? [];
      return days.map((day) => {
        const a = mine.find((x) => x.date === day);
        return a ? { done: a.done, note: a.note ?? null, byName: names.get(a.answeredBy)!, at: a.answeredAt } : null;
      });
    };

    const categories = categoriesOf(await listOf(ctx, propertyId)).map((c) => ({
      id: c.id,
      name: c.name,
      items: c.items.map((i) => ({ id: i.id, text: i.text, cells: cellsOf(i.id) })),
    }));
    const onList = new Set(categories.flatMap((c) => c.items.map((i) => i.id)));
    const removed = [...byItem.entries()]
      .filter(([itemId]) => !onList.has(itemId))
      .map(([itemId, rows]) => {
        const latest = rows.reduce((a, b) => (b.answeredAt > a.answeredAt ? b : a));
        return {
          id: itemId,
          text: latest.itemText ?? "A removed sub-task",
          categoryName: latest.categoryName ?? null,
          cells: cellsOf(itemId),
        };
      })
      .sort((a, b) => (a.categoryName ?? "").localeCompare(b.categoryName ?? "") || a.text.localeCompare(b.text));
    return { propertyId, name: property.name, from, to, today: todayInIndia(), days, categories, removed };
  },
});
