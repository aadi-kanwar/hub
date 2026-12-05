import { describe, expect, test, vi } from "vitest";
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

describe("daily to-dos", () => {
  test("admins edit the one shared list; every warden of the property answers it and sees the others' answers", async () => {
    const { admin, green, asha, ravi } = await setup();
    await admin.as.mutation(api.todos.saveList, {
      propertyId: green,
      items: [{ text: "Water tank checked" }, { text: "  Gate   locked by 11 PM " }],
    });
    let day = await ravi.as.query(api.todos.forDay, {});
    expect(day.canEditLists).toBe(false);
    expect((await admin.as.query(api.todos.forDay, {})).canEditLists).toBe(true);
    const list = day.properties.find((p) => p.name === "Green PG")!;
    expect(day.date).toBe(TODAY);
    expect(list.items.map((i) => i.text)).toEqual(["Water tank checked", "Gate locked by 11 PM"]);

    const [tank, gate] = list.items;
    await ravi.as.mutation(api.todos.answer, { propertyId: green, itemId: tank.id, done: true, note: "ignored" });
    await asha.as.mutation(api.todos.answer, { propertyId: green, itemId: gate.id, done: false, note: "Lock broken" });
    day = await asha.as.query(api.todos.forDay, {});
    const answers = day.properties.find((p) => p.name === "Green PG")!.items.map((i) => i.answer);
    expect(answers[0]).toMatchObject({ done: true, note: null, byName: "Ravi" });
    expect(answers[1]).toMatchObject({ done: false, note: "Lock broken", byName: "Asha" });

    // An admin renames and reorders; ids (and today's answers) stay with the items.
    await admin.as.mutation(api.todos.saveList, {
      propertyId: green,
      items: [{ id: gate.id, text: "Main gate locked" }, { id: tank.id, text: "Water tank checked" }, { text: "Gas off" }],
    });
    const after = (await asha.as.query(api.todos.forDay, {})).properties.find((p) => p.name === "Green PG")!;
    expect(after.items.map((i) => [i.text, i.answer?.done ?? null])).toEqual([
      ["Main gate locked", false],
      ["Water tank checked", true],
      ["Gas off", null],
    ]);

    // Clearing an answer.
    await asha.as.mutation(api.todos.answer, { propertyId: green, itemId: tank.id, done: null });
    expect((await asha.as.query(api.todos.forDay, {})).properties.find((p) => p.name === "Green PG")!.items[1].answer).toBeNull();
  });

  test("each day starts fresh; earlier days stay readable", async () => {
    const { admin, green, asha } = await setup();
    await admin.as.mutation(api.todos.saveList, { propertyId: green, items: [{ text: "Gas off" }] });
    const id = (await asha.as.query(api.todos.forDay, {})).properties.find((p) => p.name === "Green PG")!.items[0].id;
    await asha.as.mutation(api.todos.answer, { propertyId: green, itemId: id, done: true });
    vi.setSystemTime(new Date("2027-04-21T06:30:00Z"));
    const next = await asha.as.query(api.todos.forDay, {});
    expect(next.date).toBe("2027-04-21");
    expect(next.properties.find((p) => p.name === "Green PG")!.items[0].answer).toBeNull();
    const before = await asha.as.query(api.todos.forDay, { date: TODAY });
    expect(before.properties.find((p) => p.name === "Green PG")!.items[0].answer?.done).toBe(true);
  });

  test("only admins change lists; other properties' wardens, staff and residents can't see them", async () => {
    const { admin, green, asha, redWarden, staff } = await setup();
    await admin.as.mutation(api.todos.saveList, { propertyId: green, items: [{ text: "Admin item" }] });
    expect((await admin.as.query(api.todos.forDay, {})).properties.map((p) => p.name)).toEqual(["Blue PG", "Green PG", "Red PG"]);
    // Wardens answer but don't change the list, not even for their own property.
    expect(await errorCode(asha.as.mutation(api.todos.saveList, { propertyId: green, items: [] }))).toBe("FORBIDDEN");
    expect(await errorCode(redWarden.as.mutation(api.todos.saveList, { propertyId: green, items: [] }))).toBe("FORBIDDEN");
    expect((await redWarden.as.query(api.todos.forDay, {})).properties.map((p) => p.name)).toEqual(["Red PG"]);
    expect((await staff.as.query(api.todos.forDay, {})).properties).toEqual([]);
    expect(await errorCode(staff.as.mutation(api.todos.saveList, { propertyId: green, items: [] }))).toBe("FORBIDDEN");
  });

  test("empty, over-long and unknown items are refused", async () => {
    const { admin, green, asha } = await setup();
    expect(await errorCode(admin.as.mutation(api.todos.saveList, { propertyId: green, items: [{ text: " " }] }))).toBe("INVALID_INPUT");
    expect(await errorCode(admin.as.mutation(api.todos.saveList, { propertyId: green, items: [{ text: "x".repeat(121) }] }))).toBe("INVALID_INPUT");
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
    expect(today.lastDeep).toEqual({ "room:203": TODAY });
    const yesterday = await ravi.as.query(api.housekeeping.day, { propertyId: green, date: YESTERDAY });
    expect(yesterday.marks).toMatchObject([{ place: "area:kitchen", category: "mop" }]);
    expect(yesterday.lastDeep).toEqual({});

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
