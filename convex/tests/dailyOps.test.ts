import { describe, expect, test, vi } from "vitest";
import type { FunctionReturnType } from "convex/server";
import { api } from "../_generated/api";
import { addPerson, addProperty, errorCode, seedAdmin, setupTest } from "./harness.test-utils";

// The test clock is 2027-04-20 06:30 UTC: 12:00 in India, so "today" is 2027-04-20.
const TODAY = "2027-04-20";
const YESTERDAY = "2027-04-19";

async function setup() {
  const t = await setupTest();
  const admin = await seedAdmin(t);
  const green = await addProperty(t, "Green PG");
  const blue = await addProperty(t, "Blue PG");
  const red = await addProperty(t, "Red PG");
  // Two wardens share Green PG; one of them also manages Blue PG.
  const asha = await addPerson(t, admin, { name: "Asha", profileType: "warden", propertyIds: [green, blue] });
  const ravi = await addPerson(t, admin, { name: "Ravi", profileType: "warden", propertyIds: [green] });
  const redWarden = await addPerson(t, admin, { name: "Red Warden", profileType: "warden", propertyIds: [red] });
  const staff = await addPerson(t, admin, { name: "Staff", profileType: "staff", propertyIds: [green] });
  return { t, admin, green, blue, red, asha, ravi, redWarden, staff };
}

describe("wardens and properties", () => {
  test("a property can have several wardens, and a warden several properties", async () => {
    const { asha, ravi } = await setup();
    const ashaSees = (await asha.as.query(api.todos.forDay, {})).properties.map((p) => p.name);
    const raviSees = (await ravi.as.query(api.todos.forDay, {})).properties.map((p) => p.name);
    expect(ashaSees).toEqual(["Blue PG", "Green PG"]);
    expect(raviSees).toEqual(["Green PG"]);
  });
});

/** The Green PG card of a forDay result. */
const greenOf = (day: FunctionReturnType<typeof api.todos.forDay>) => day.properties.find((p) => p.name === "Green PG")!;
const flat = (card: ReturnType<typeof greenOf>) => card.categories.flatMap((c) => c.items);

describe("daily to-dos", () => {
  test("admins build categories with sub-tasks; every warden of the property answers them", async () => {
    const { admin, green, asha, ravi } = await setup();
    await admin.as.mutation(api.todos.saveList, {
      propertyId: green,
      categories: [
        { name: " Security ", items: [{ text: "Main gate locked by 11 PM" }, { text: "  CCTV   recording " }] },
        { name: "Water", items: [{ text: "Water tank checked" }] },
      ],
    });
    let day = await ravi.as.query(api.todos.forDay, {});
    expect(day.canEditLists).toBe(false);
    expect((await admin.as.query(api.todos.forDay, {})).canEditLists).toBe(true);
    expect(day.date).toBe(TODAY);
    expect(greenOf(day).categories.map((c) => [c.name, c.items.map((i) => i.text)])).toEqual([
      ["Security", ["Main gate locked by 11 PM", "CCTV recording"]],
      ["Water", ["Water tank checked"]],
    ]);

    const [gate, cctv, tank] = flat(greenOf(day));
    await ravi.as.mutation(api.todos.answer, { propertyId: green, itemId: tank.id, done: true, note: "ignored" });
    await asha.as.mutation(api.todos.answer, { propertyId: green, itemId: gate.id, done: false, note: "Lock broken" });
    day = await asha.as.query(api.todos.forDay, {});
    const answers = flat(greenOf(day)).map((i) => i.answer);
    expect(answers[2]).toMatchObject({ done: true, note: null, byName: "Ravi" });
    expect(answers[0]).toMatchObject({ done: false, note: "Lock broken", byName: "Asha" });

    // The admin renames a category, moves a sub-task to another category and adds one;
    // ids (and today's answers) stay with the sub-tasks.
    const [security, water] = greenOf(day).categories;
    await admin.as.mutation(api.todos.saveList, {
      propertyId: green,
      categories: [
        { id: water.id, name: "Water and gas", items: [{ id: tank.id, text: "Water tank checked" }, { id: gate.id, text: "Gate locked" }, { text: "Gas off" }] },
        { id: security.id, name: "Security", items: [{ id: cctv.id, text: "CCTV recording" }] },
      ],
    });
    const after = greenOf(await asha.as.query(api.todos.forDay, {}));
    expect(after.categories.map((c) => [c.id, c.name])).toEqual([
      [water.id, "Water and gas"],
      [security.id, "Security"],
    ]);
    expect(flat(after).map((i) => [i.text, i.answer?.done ?? null])).toEqual([
      ["Water tank checked", true],
      ["Gate locked", false],
      ["Gas off", null],
      ["CCTV recording", null],
    ]);

    // Clearing an answer.
    await asha.as.mutation(api.todos.answer, { propertyId: green, itemId: tank.id, done: null });
    expect(flat(greenOf(await asha.as.query(api.todos.forDay, {})))[0].answer).toBeNull();
  });

  test("a list saved before categories shows as one General category, answers kept", async () => {
    const { t, green, asha } = await setup();
    await t.run((ctx) =>
      ctx.db.insert("todoLists", { propertyId: green, items: [{ id: "old1", text: "Gas off" }], updatedAt: Date.now() }),
    );
    await asha.as.mutation(api.todos.answer, { propertyId: green, itemId: "old1", done: true });
    const card = greenOf(await asha.as.query(api.todos.forDay, {}));
    expect(card.categories).toMatchObject([{ id: "general", name: "General", items: [{ id: "old1", text: "Gas off", answer: { done: true } }] }]);
  });

  test("each day starts fresh; earlier days stay readable", async () => {
    const { admin, green, asha } = await setup();
    await admin.as.mutation(api.todos.saveList, { propertyId: green, categories: [{ name: "Kitchen", items: [{ text: "Gas off" }] }] });
    const id = flat(greenOf(await asha.as.query(api.todos.forDay, {})))[0].id;
    await asha.as.mutation(api.todos.answer, { propertyId: green, itemId: id, done: true });
    vi.setSystemTime(new Date("2027-04-21T06:30:00Z"));
    const next = await asha.as.query(api.todos.forDay, {});
    expect(next.date).toBe("2027-04-21");
    expect(flat(greenOf(next))[0].answer).toBeNull();
    const before = await asha.as.query(api.todos.forDay, { date: TODAY });
    expect(flat(greenOf(before))[0].answer?.done).toBe(true);
  });

  test("only admins change lists; other properties' wardens, staff and residents can't see them", async () => {
    const { admin, green, asha, redWarden, staff } = await setup();
    await admin.as.mutation(api.todos.saveList, { propertyId: green, categories: [{ name: "Admin", items: [{ text: "Admin item" }] }] });
    expect((await admin.as.query(api.todos.forDay, {})).properties.map((p) => p.name)).toEqual(["Blue PG", "Green PG", "Red PG"]);
    // Wardens answer but don't change the list, not even for their own property.
    expect(await errorCode(asha.as.mutation(api.todos.saveList, { propertyId: green, categories: [] }))).toBe("FORBIDDEN");
    expect(await errorCode(redWarden.as.mutation(api.todos.saveList, { propertyId: green, categories: [] }))).toBe("FORBIDDEN");
    expect((await redWarden.as.query(api.todos.forDay, {})).properties.map((p) => p.name)).toEqual(["Red PG"]);
    expect((await staff.as.query(api.todos.forDay, {})).properties).toEqual([]);
    expect(await errorCode(staff.as.mutation(api.todos.saveList, { propertyId: green, categories: [] }))).toBe("FORBIDDEN");
  });

  test("unnamed or duplicate categories, empty or over-long sub-tasks and unknown items are refused", async () => {
    const { admin, green, asha } = await setup();
    const save = (categories: { name: string; items: { text: string }[] }[]) =>
      errorCode(admin.as.mutation(api.todos.saveList, { propertyId: green, categories }));
    expect(await save([{ name: " ", items: [] }])).toBe("INVALID_INPUT");
    expect(await save([{ name: "A", items: [] }, { name: "a", items: [] }])).toBe("INVALID_INPUT");
    expect(await save([{ name: "A", items: [{ text: " " }] }])).toBe("INVALID_INPUT");
    expect(await save([{ name: "A", items: [{ text: "x".repeat(121) }] }])).toBe("INVALID_INPUT");
    expect(await save([{ name: "A", items: [] }])).toBe("NO_ERROR");
    expect(await errorCode(asha.as.mutation(api.todos.answer, { propertyId: green, itemId: "nope", done: true }))).toBe("NOT_FOUND");
  });
});

describe("housekeeping", () => {
  async function withBoard() {
    const s = await setup();
    await s.admin.as.mutation(api.bedBoard.create, { propertyId: s.green, start: "starter" });
    return s;
  }

  test("rooms come from the bed board, plus the default common areas", async () => {
    const { asha, green, blue } = await withBoard();
    const p = await asha.as.query(api.housekeeping.places, { propertyId: green });
    expect(p.hasBoard).toBe(true);
    expect(p.floors.map((f) => f.rooms.length)).toEqual([8, 15, 15, 8]);
    expect(p.areas.map((a) => a.name)).toEqual(["Corridor", "Kitchen", "Common washroom", "Stairs"]);
    const noBoard = await asha.as.query(api.housekeeping.places, { propertyId: blue });
    expect(noBoard.hasBoard).toBe(false);
    expect(noBoard.floors).toEqual([]);
  });

  test("wardens mark today or yesterday, a whole row at once; older days are read-only", async () => {
    const { asha, ravi, green } = await withBoard();
    const ALL = ["sweep", "mop", "washroom", "dusting", "deep"] as const;
    await asha.as.mutation(api.housekeeping.setPlan, { propertyId: green, date: TODAY, categories: [...ALL] });
    await ravi.as.mutation(api.housekeeping.setPlan, { propertyId: green, date: YESTERDAY, categories: ["mop"] });
    await asha.as.mutation(api.housekeeping.mark, {
      propertyId: green,
      date: TODAY,
      places: ["room:203"],
      categories: ["sweep", "mop", "washroom", "dusting", "deep"],
      done: true,
    });
    await ravi.as.mutation(api.housekeeping.mark, { propertyId: green, date: YESTERDAY, places: ["area:kitchen"], categories: ["mop"], done: true });
    await ravi.as.mutation(api.housekeeping.mark, { propertyId: green, date: TODAY, places: ["room:203"], categories: ["dusting"], done: false });
    const today = await ravi.as.query(api.housekeeping.day, { propertyId: green, date: TODAY });
    expect(today.canMark).toBe(true);
    expect(today.marks.map((m) => m.category).sort()).toEqual(["deep", "mop", "sweep", "washroom"]);
    expect(today.marks[0].byName).toBe("Asha");
    const yesterday = await ravi.as.query(api.housekeeping.day, { propertyId: green, date: YESTERDAY });
    expect(yesterday.marks).toMatchObject([{ place: "area:kitchen", category: "mop" }]);

    const old = await ravi.as.query(api.housekeeping.day, { propertyId: green, date: "2027-04-18" });
    expect(old.canMark).toBe(false);
    expect(
      await errorCode(ravi.as.mutation(api.housekeeping.mark, { propertyId: green, date: "2027-04-18", places: ["room:203"], categories: ["mop"], done: true })),
    ).toBe("INVALID_INPUT");
    expect(
      await errorCode(ravi.as.mutation(api.housekeeping.mark, { propertyId: green, date: TODAY, places: ["room:999"], categories: ["mop"], done: true })),
    ).toBe("NOT_FOUND");
  });

  test("common areas can be edited; renamed areas keep their marks", async () => {
    const { asha, green } = await withBoard();
    await asha.as.mutation(api.housekeeping.setPlan, { propertyId: green, date: TODAY, categories: ["sweep"] });
    await asha.as.mutation(api.housekeeping.mark, { propertyId: green, date: TODAY, places: ["area:kitchen"], categories: ["sweep"], done: true });
    await asha.as.mutation(api.housekeeping.saveAreas, {
      propertyId: green,
      areas: [{ id: "kitchen", name: "Dining and kitchen" }, { name: "Terrace" }],
    });
    const p = await asha.as.query(api.housekeeping.places, { propertyId: green });
    expect(p.areas.map((a) => a.name)).toEqual(["Dining and kitchen", "Terrace"]);
    expect(p.areas[0].id).toBe("kitchen");
    expect((await asha.as.query(api.housekeeping.day, { propertyId: green, date: TODAY })).marks).toHaveLength(1);
    expect(
      await errorCode(asha.as.mutation(api.housekeeping.saveAreas, { propertyId: green, areas: [{ name: "A" }, { name: "a" }] })),
    ).toBe("INVALID_INPUT");
  });

  test("each day, only the chosen categories can be ticked; dropping one clears its ticks", async () => {
    const { asha, ravi, green } = await withBoard();
    const fresh = await asha.as.query(api.housekeeping.day, { propertyId: green, date: TODAY });
    expect(fresh.planChosen).toBe(false);
    expect(fresh.planned).toEqual([]);
    expect(
      await errorCode(asha.as.mutation(api.housekeeping.mark, { propertyId: green, date: TODAY, places: ["room:201"], categories: ["sweep"], done: true })),
    ).toBe("INVALID_INPUT");

    // Chosen in any order; kept in the usual order. Another warden of the property sees the same plan.
    await asha.as.mutation(api.housekeeping.setPlan, { propertyId: green, date: TODAY, categories: ["washroom", "sweep"] });
    let day = await ravi.as.query(api.housekeeping.day, { propertyId: green, date: TODAY });
    expect(day.planChosen).toBe(true);
    expect(day.planned).toEqual(["sweep", "washroom"]);
    await ravi.as.mutation(api.housekeeping.mark, { propertyId: green, date: TODAY, places: ["room:201", "room:202"], categories: ["sweep", "washroom"], done: true });
    expect(
      await errorCode(ravi.as.mutation(api.housekeeping.mark, { propertyId: green, date: TODAY, places: ["room:201"], categories: ["mop"], done: true })),
    ).toBe("INVALID_INPUT");

    // Dropping Washroom clears its ticks; Sweep's stay.
    await asha.as.mutation(api.housekeeping.setPlan, { propertyId: green, date: TODAY, categories: ["sweep"] });
    day = await ravi.as.query(api.housekeeping.day, { propertyId: green, date: TODAY });
    expect(day.planned).toEqual(["sweep"]);
    expect(day.marks.map((m) => `${m.place} ${m.category}`).sort()).toEqual(["room:201 sweep", "room:202 sweep"]);
    // Adding it back starts it empty.
    await asha.as.mutation(api.housekeeping.setPlan, { propertyId: green, date: TODAY, categories: ["sweep", "washroom"] });
    expect((await ravi.as.query(api.housekeeping.day, { propertyId: green, date: TODAY })).marks).toHaveLength(2);

    // Older days can't be planned.
    expect(
      await errorCode(asha.as.mutation(api.housekeeping.setPlan, { propertyId: green, date: "2027-04-18", categories: ["sweep"] })),
    ).toBe("INVALID_INPUT");
  });

  test("staff and other properties' wardens can't see or mark it", async () => {
    const { staff, redWarden, green } = await withBoard();
    expect(await errorCode(staff.as.query(api.housekeeping.places, { propertyId: green }))).toBe("FORBIDDEN");
    expect(await errorCode(redWarden.as.query(api.housekeeping.day, { propertyId: green, date: TODAY }))).toBe("NOT_FOUND");
    expect(
      await errorCode(redWarden.as.mutation(api.housekeeping.mark, { propertyId: green, date: TODAY, places: ["room:201"], categories: ["mop"], done: true })),
    ).toBe("NOT_FOUND");
    expect(
      await errorCode(redWarden.as.mutation(api.housekeeping.setPlan, { propertyId: green, date: TODAY, categories: ["mop"] })),
    ).toBe("NOT_FOUND");
  });
});

describe("to-do history", () => {
  test("admins see each day's answers per sub-task, including sub-tasks since removed", async () => {
    const { t, admin, green, blue, asha, ravi } = await setup();
    await admin.as.mutation(api.todos.saveList, {
      propertyId: green,
      categories: [{ name: "Kitchen", items: [{ text: "Gas off" }, { text: "Fridge clean" }] }],
    });
    const [gas, fridge] = flat(greenOf(await asha.as.query(api.todos.forDay, {})));
    // Yesterday: Gas off was a No; an older answer, saved before wording was kept, belongs to a sub-task now gone.
    // (The test clock only moves forward, so yesterday's answers are stored directly.)
    await t.run(async (ctx) => {
      await ctx.db.insert("todoAnswers", {
        propertyId: green, date: YESTERDAY, itemId: gas.id, itemText: "Gas off", categoryName: "Kitchen",
        done: false, note: "Cylinder leaking", answeredBy: ravi.userId, answeredAt: Date.now(),
      });
      await ctx.db.insert("todoAnswers", { propertyId: green, date: YESTERDAY, itemId: "gone1", done: true, answeredBy: asha.userId, answeredAt: Date.now() });
    });
    await asha.as.mutation(api.todos.answer, { propertyId: green, itemId: gas.id, done: true });
    await asha.as.mutation(api.todos.answer, { propertyId: green, itemId: fridge.id, done: true });
    // Today the admin drops "Fridge clean": its answer moves under removed, with its wording.
    await admin.as.mutation(api.todos.saveList, {
      propertyId: green,
      categories: [{ name: "Kitchen", items: [{ id: gas.id, text: "Gas off" }] }],
    });

    const h = await admin.as.query(api.todos.history, { propertyId: green, from: "2027-04-18", to: TODAY });
    expect(h.name).toBe("Green PG");
    expect(h.days).toEqual(["2027-04-18", YESTERDAY, TODAY]);
    expect(h.categories).toHaveLength(1);
    const [row] = h.categories[0].items;
    expect(row.text).toBe("Gas off");
    expect(row.cells[0]).toBeNull();
    expect(row.cells[1]).toMatchObject({ done: false, note: "Cylinder leaking", byName: "Ravi" });
    expect(row.cells[2]).toMatchObject({ done: true, note: null, byName: "Asha" });
    expect(h.removed.map((r) => [r.text, r.categoryName, r.cells.map((c) => c?.done ?? null)])).toEqual([
      ["A removed sub-task", null, [null, true, null]],
      ["Fridge clean", "Kitchen", [null, null, true]],
    ]);
    // Other properties' answers don't leak in.
    const other = await admin.as.query(api.todos.history, { propertyId: blue, from: "2027-04-18", to: TODAY });
    expect([other.categories, other.removed]).toEqual([[], []]);
  });

  test("only admins see history, for at most 31 days in order", async () => {
    const { admin, green, asha, staff } = await setup();
    const ask = (from: string, to: string) => errorCode(admin.as.query(api.todos.history, { propertyId: green, from, to }));
    expect(await errorCode(asha.as.query(api.todos.history, { propertyId: green, from: TODAY, to: TODAY }))).toBe("FORBIDDEN");
    expect(await errorCode(staff.as.query(api.todos.history, { propertyId: green, from: TODAY, to: TODAY }))).toBe("FORBIDDEN");
    expect(await ask(TODAY, YESTERDAY)).toBe("INVALID_INPUT");
    expect(await ask("2027-03-20", TODAY)).toBe("INVALID_INPUT");
    expect(await ask("20 April", TODAY)).toBe("INVALID_INPUT");
    expect((await admin.as.query(api.todos.history, { propertyId: green, from: "2027-03-21", to: TODAY })).days).toHaveLength(31);
  });
});
