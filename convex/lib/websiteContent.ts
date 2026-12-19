import { v, type Infer } from "convex/values";

/**
 * The public website's content (livoza.org): text, rents, photos, house codes,
 * places nearby and upcoming residences. Everything here is shown publicly,
 * so it must never hold a resident's personal details.
 */
const vPair = v.object({ k: v.string(), v: v.string() });
const vPhoto = v.object({ src: v.string(), alt: v.string() });
export const WEBSITE_ROOM_TYPES = ["Single", "Double", "Triple", "Four-sharing"] as const;
const vWebsiteRoomType = v.union(...WEBSITE_ROOM_TYPES.map((t) => v.literal(t)));

export const vWebsiteContent = v.object({
  site: v.object({
    whatsapp: v.string(),
    whatsappDisplay: v.string(),
    instagram: v.string(),
    fromRent: v.string(),
  }),
  values: v.array(v.object({ t: v.string(), d: v.string() })),
  highlights: v.array(v.string()),
  faqs: v.array(v.object({ q: v.string(), a: v.string() })),
  locations: v.array(
    v.object({
      slug: v.string(),
      name: v.string(),
      campus: v.string(),
      intro: v.string(),
      cardPhoto: vPhoto,
      near: v.array(vPair),
    }),
  ),
  residences: v.array(
    v.object({
      slug: v.string(),
      no: v.string(),
      name: v.string(),
      location: v.string(),
      residents: v.string(),
      tagline: v.string(),
      story: v.string(),
      walk: v.string(),
      address: v.string(),
      mapsUrl: v.string(),
      photos: v.array(vPhoto),
      rooms: v.array(v.object({ type: vWebsiteRoomType, note: v.string(), rent: v.string() })),
      inclusions: v.array(v.object({ title: v.string(), items: v.array(v.string()) })),
      rules: v.array(vPair),
    }),
  ),
  upcoming: v.array(
    v.object({
      no: v.string(),
      location: v.string(),
      area: v.string(),
      name: v.string(),
      when: v.string(),
      note: v.string(),
      stage: v.number(),
    }),
  ),
});
export type WebsiteContent = Infer<typeof vWebsiteContent>;

export const WEBSITE_LIMITS = {
  /** Longest single piece of text. */
  text: 2000,
  /** Most items in any list. */
  list: 100,
  /** Whole content, as JSON. Convex documents can be 1 MB; stay well under. */
  totalBytes: 400_000,
};

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function photoProblem(src: string): string | null {
  if (src.startsWith("/") && !src.startsWith("//")) return null;
  try {
    const url = new URL(src);
    return url.protocol === "https:" ? null : "Photo addresses must start with https:// or /.";
  } catch {
    return "A photo address isn't a valid web address.";
  }
}

function linkProblem(href: string): string | null {
  if (href === "") return null;
  try {
    return new URL(href).protocol === "https:" ? null : "Links must start with https://.";
  } catch {
    return "A link isn't a valid web address.";
  }
}

/**
 * Checks content beyond its shape. Returns a message for the person editing,
 * or null when it's fine.
 */
export function websiteContentProblem(c: WebsiteContent): string | null {
  if (JSON.stringify(c).length > WEBSITE_LIMITS.totalBytes) return "That's too much content to save at once.";

  const lists: unknown[][] = [c.values, c.highlights, c.faqs, c.locations, c.residences, c.upcoming];
  for (const l of c.locations) lists.push(l.near);
  for (const r of c.residences) lists.push(r.photos, r.rooms, r.inclusions, r.rules, ...r.inclusions.map((g) => g.items));
  if (lists.some((l) => l.length > WEBSITE_LIMITS.list)) return `Lists can have at most ${WEBSITE_LIMITS.list} items.`;

  let tooLong = false;
  JSON.stringify(c, (_k, value: unknown) => {
    if (typeof value === "string" && value.length > WEBSITE_LIMITS.text) tooLong = true;
    return value;
  });
  if (tooLong) return `Each piece of text can be at most ${WEBSITE_LIMITS.text} characters.`;

  if (!/^\d{8,15}$/.test(c.site.whatsapp)) return "The WhatsApp number should be digits only, with the country code.";

  const locSlugs = c.locations.map((l) => l.slug);
  const resSlugs = c.residences.map((r) => r.slug);
  for (const s of [...locSlugs, ...resSlugs]) if (!SLUG.test(s)) return `"${s}" can't be used in a web address.`;
  if (new Set(locSlugs).size !== locSlugs.length) return "Two locations have the same web address.";
  if (new Set(resSlugs).size !== resSlugs.length) return "Two residences have the same web address.";

  for (const r of c.residences) {
    if (!r.name.trim()) return "Every residence needs a name.";
    if (!locSlugs.includes(r.location)) return `Livoza ${r.name} is in a location that doesn't exist.`;
    const types = r.rooms.map((x) => x.type);
    if (new Set(types).size !== types.length) return `Livoza ${r.name} lists a room type twice.`;
    const problem = linkProblem(r.mapsUrl) ?? r.photos.map((p) => photoProblem(p.src)).find((x) => x !== null) ?? null;
    if (problem) return problem;
  }
  for (const l of c.locations) {
    if (!l.name.trim()) return "Every location needs a name.";
    const problem = photoProblem(l.cardPhoto.src);
    if (problem) return problem;
  }
  for (const u of c.upcoming) {
    if (!Number.isInteger(u.stage) || u.stage < 0 || u.stage > 4) return "Progress must be between Planned and Open.";
    if (u.location !== "" && !locSlugs.includes(u.location)) return `${u.name} is in a location that doesn't exist.`;
  }
  return null;
}
