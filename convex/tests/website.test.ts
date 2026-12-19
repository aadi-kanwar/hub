import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { WebsiteContent } from "../lib/websiteContent";
import { PASSWORD, activityTypes, addPerson, addProperty, errorCode, seedAdmin, setupTest, signIn } from "./harness.test-utils";

function sample(): WebsiteContent {
  return {
    site: { whatsapp: "919353477987", whatsappDisplay: "+91 93534 77987", instagram: "", fromRent: "" },
    values: [{ t: "Premium, never pricey", d: "Priced honestly." }],
    highlights: ["High-speed Wi-Fi"],
    faqs: [{ q: "Are meals included?", a: "Yes." }],
    locations: [
      { slug: "yeshwanthpur", name: "Yeshwanthpur", campus: "Christ University · YPR", intro: "Leafy.", cardPhoto: { src: "/photos/a.jpg", alt: "" }, near: [{ k: "Metro station", v: "1.6 km" }] },
    ],
    residences: [
      {
        slug: "livoza-yeshwanthpur", no: "01", name: "Yeshwanthpur", location: "yeshwanthpur", residents: "Women only",
        tagline: "", story: "", walk: "2 minutes", address: "", mapsUrl: "https://maps.app.goo.gl/x",
        photos: [{ src: "https://images.example.com/a.jpg", alt: "Room" }],
        rooms: [{ type: "Single", note: "A room of your own", rent: "" }],
        inclusions: [{ title: "In your room", items: ["Balcony"] }],
        rules: [{ k: "In-time", v: "" }],
      },
    ],
    upcoming: [{ no: "03", location: "yeshwanthpur", area: "Yeshwanthpur", name: "Second residence", when: "", note: "", stage: 2 }],
  };
}

describe("website content", () => {
  test("anyone can read it; it's empty until the first save", async () => {
    const t = await setupTest();
    expect(await t.query(api.website.content, {})).toBeNull();
  });

  test("a master admin saves it, it's public, versions go up and the change is logged", async () => {
    const t = await setupTest();
    const admin = await seedAdmin(t);
    expect(await admin.as.mutation(api.website.save, { content: sample(), baseVersion: 0 })).toEqual({ version: 1 });
    const read = await t.query(api.website.content, {});
    expect(read?.version).toBe(1);
    expect(read?.content.residences[0].name).toBe("Yeshwanthpur");
    const changed = { ...sample(), highlights: ["Laundry"] };
    expect(await admin.as.mutation(api.website.save, { content: changed, baseVersion: 1 })).toEqual({ version: 2 });
    expect((await t.query(api.website.content, {}))?.content.highlights).toEqual(["Laundry"]);
    expect((await activityTypes(t)).filter((x) => x === "website_changed")).toHaveLength(2);
  });

  test("a save from an older version is refused, so a newer edit isn't lost", async () => {
    const t = await setupTest();
    const admin = await seedAdmin(t);
    await admin.as.mutation(api.website.save, { content: sample(), baseVersion: 0 });
    expect(await errorCode(admin.as.mutation(api.website.save, { content: sample(), baseVersion: 0 }))).toBe("CONFLICT");
  });

  test("only active master admins who chose their own password can save", async () => {
    const t = await setupTest();
    const admin = await seedAdmin(t);
    const save = { content: sample(), baseVersion: 0 };
    const propertyId = await addProperty(t);
    expect(await errorCode(t.mutation(api.website.save, save))).toBe("NOT_SIGNED_IN");
    for (const profileType of ["warden", "staff"] as const) {
      const person = await addPerson(t, admin, { name: profileType, profileType, propertyIds: [propertyId] });
      expect(await errorCode(person.as.mutation(api.website.save, save))).toBe("FORBIDDEN");
      expect((await person.as.query(api.website.editorStatus, {})).status).toBe("not_admin");
    }
    const fresh = await addPerson(t, admin, { name: "New Admin" });
    await t.run((ctx) => ctx.db.patch(fresh.userId, { mustChangePassword: true }));
    expect(await errorCode(fresh.as.mutation(api.website.save, save))).toBe("PASSWORD_CHANGE_REQUIRED");
    expect((await fresh.as.query(api.website.editorStatus, {})).status).toBe("change_password");
    expect(await t.query(api.website.content, {})).toBeNull();
  });

  test("editor status for signed out and admin", async () => {
    const t = await setupTest();
    const admin = await seedAdmin(t, "Owner");
    expect(await t.query(api.website.editorStatus, {})).toEqual({ status: "signed_out" });
    expect(await admin.as.query(api.website.editorStatus, {})).toEqual({ status: "admin", name: "Owner" });
  });

  test("a hub sign-in (phone and password) is what the website admin uses", async () => {
    const t = await setupTest();
    const admin = await seedAdmin(t);
    expect((await signIn(t, admin.phone, PASSWORD)).tokens?.token).toBeTruthy();
  });

  test("bad content is refused with a plain reason", async () => {
    const t = await setupTest();
    const admin = await seedAdmin(t);
    const bad: [string, (c: WebsiteContent) => void][] = [
      ["slug", (c) => { c.residences[0].slug = "Livoza YPR"; }],
      ["location", (c) => { c.residences[0].location = "nowhere"; }],
      ["photo", (c) => { c.residences[0].photos[0].src = "javascript:alert(1)"; }],
      ["http photo", (c) => { c.locations[0].cardPhoto.src = "http://x.example/a.jpg"; }],
      ["maps", (c) => { c.residences[0].mapsUrl = "javascript:alert(1)"; }],
      ["whatsapp", (c) => { c.site.whatsapp = "+91 abc"; }],
      ["stage", (c) => { c.upcoming[0].stage = 9; }],
      ["long", (c) => { c.faqs[0].a = "x".repeat(2001); }],
      ["dup room", (c) => { c.residences[0].rooms.push({ type: "Single", note: "", rent: "" }); }],
      ["dup slug", (c) => { c.residences.push({ ...c.residences[0] }); }],
    ];
    for (const [, change] of bad) {
      const c = sample();
      change(c);
      expect(await errorCode(admin.as.mutation(api.website.save, { content: c, baseVersion: 0 }))).toBe("INVALID_INPUT");
    }
    expect(await t.query(api.website.content, {})).toBeNull();
  });
});
