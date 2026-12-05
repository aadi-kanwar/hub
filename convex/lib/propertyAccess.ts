import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { appError } from "./errors";
import type { SignedInViewer } from "./functions";
import { profileTypeOf, propertyIdsOf } from "./profiles";

type ReadCtx = Pick<QueryCtx, "db">;

/**
 * The properties a person manages: master admins every active property,
 * wardens/managers the active properties they're assigned to (one or more;
 * a property can have several wardens). Staff and residents: none, refused.
 * Used by the bed board, daily to-dos and housekeeping.
 */
export async function managedProperties(ctx: ReadCtx, viewer: SignedInViewer): Promise<Doc<"properties">[]> {
  const type = profileTypeOf(viewer.user);
  if (type === "admin") {
    return await ctx.db
      .query("properties")
      .withIndex("by_status", (q) => q.eq("status", "active"))
      .collect();
  }
  if (type !== "warden") throw appError("FORBIDDEN");
  const ids = await propertyIdsOf(ctx, viewer.userId);
  const properties = await Promise.all(ids.map((id) => ctx.db.get(id)));
  return properties.filter((p): p is Doc<"properties"> => p !== null && p.status === "active");
}

/** True for admins and wardens/managers (the people who manage properties). */
export function managesProperties(viewer: SignedInViewer): boolean {
  const type = profileTypeOf(viewer.user);
  return type === "admin" || type === "warden";
}

/** One property the person manages, or NOT_FOUND (never says whether it exists). */
export async function requireManagedProperty(
  ctx: ReadCtx,
  viewer: SignedInViewer,
  propertyId: Id<"properties">,
  notFound = "That property wasn't found.",
): Promise<Doc<"properties">> {
  const property = (await managedProperties(ctx, viewer)).find((p) => p._id === propertyId);
  if (property === undefined) throw appError("NOT_FOUND", notFound);
  return property;
}

/** Today's date in India, "2026-12-05". */
export function todayInIndia(now = Date.now()): string {
  return new Date(now + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** The day before `iso`. */
export function dayBefore(iso: string): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
