import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  vActivityType,
  vAdminStatus,
  vBoardField,
  vBoardFloor,
  vBoardRoom,
  vHousekeepingCategory,
  vProfileType,
  vRecordStatus,
  vSyncKind,
  vTenant,
  vTenantStatus,
} from "./lib/validators";
import { vWebsiteContent } from "./lib/websiteContent";

/**
 * Livoza Hub data model: the one sign-in for everyone. The hub owns people
 * (with one profile type each), organisations, properties and who belongs
 * to which property. Each tool keeps its own copy of the people it needs,
 * kept up to date by sync jobs (convex/sync.ts).
 *
 * Convex has no unique constraints; "one per X" rules are enforced inside
 * the mutation that inserts the row.
 */
export default defineSchema({
  ...authTables,

  // Convex Auth's users table, plus each person's hub details.
  users: defineTable({
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()), // E.164: the login identifier (unique)
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    /** Absent only for a moment while an account is being created. */
    status: v.optional(vAdminStatus),
    /** Absent on rows from before profile types: those are all master admins. */
    profileType: v.optional(vProfileType),
    /** A resident's room, passed to Dine. */
    roomNumber: v.optional(v.string()),
    /** Set when the account was created or its password reset; cleared once they choose their own. */
    mustChangePassword: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    createdBy: v.optional(v.id("users")), // absent for the seeded first admin
    deactivatedAt: v.optional(v.number()),
    deactivatedBy: v.optional(v.id("users")),
  })
    .index("email", ["email"])
    .index("phone", ["phone"])
    .index("by_status", ["status"]),

  organizations: defineTable({
    name: v.string(),
    status: vRecordStatus,
    createdAt: v.number(),
  }),

  properties: defineTable({
    organizationId: v.id("organizations"),
    name: v.string(),
    /** Residents sign up with it. Unique; stays the same until an admin changes it. */
    joinCode: v.string(),
    joinCodeUpdatedAt: v.number(),
    status: vRecordStatus,
    createdAt: v.number(),
  })
    .index("by_joinCode", ["joinCode"])
    .index("by_status", ["status"]),

  /**
   * Who belongs to which property. A resident has exactly one row; a
   * warden or staff member one or more; a master admin none (they cover
   * every property). One row per user + property.
   */
  memberships: defineTable({
    userId: v.id("users"),
    propertyId: v.id("properties"),
    createdAt: v.number(),
    createdBy: v.optional(v.id("users")), // absent for self sign-up
  })
    .index("by_user", ["userId"])
    .index("by_property", ["propertyId"]),

  /**
   * Changes waiting to be sent to the tools. A job is deleted once the tool
   * confirms; until then a scheduled job retries it. The data sent is never
   * stored: it's rebuilt from the current rows when the job is sent.
   */
  syncJobs: defineTable({
    toolId: v.string(),
    kind: vSyncKind,
    userId: v.optional(v.id("users")),
    propertyId: v.optional(v.id("properties")),
    /** End this person's open tool logins too (type, properties or status changed). */
    revoke: v.boolean(),
    /** Goes up each time a new change joins the job, so a send of older data never deletes it. */
    version: v.number(),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_nextAttemptAt", ["nextAttemptAt"])
    .index("by_user", ["userId"])
    .index("by_tool_user", ["toolId", "userId"])
    .index("by_tool_property", ["toolId", "propertyId"]),

  /**
   * Which of a tool's own property rows a hub property was matched to by the
   * import. Sent with the property, so the tool links that row instead of
   * making a new one. Properties added later need no link.
   */
  toolPropertyLinks: defineTable({
    toolId: v.string(),
    propertyId: v.id("properties"),
    toolPropertyId: v.string(),
  }).index("by_tool_property", ["toolId", "propertyId"]),

  /**
   * One bed board per property (convex/bedBoard.ts): its floors, rooms and
   * the columns kept for each tenant. `version` goes up with every change, so
   * a whole-table or layout save made from an older copy is refused instead
   * of overwriting someone else's change.
   */
  bedBoards: defineTable({
    propertyId: v.id("properties"),
    floors: v.array(vBoardFloor),
    rooms: v.array(vBoardRoom),
    fields: v.array(vBoardField),
    version: v.number(),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("users")),
  }).index("by_property", ["propertyId"]),

  /**
   * Who is in (or booked for, or leaving) each bed. One row per property +
   * bed ("203-A"); a vacant bed has no row. Tenant details are visible to
   * master admins, and to the property's wardens only for the columns
   * marked for them.
   */
  bedEntries: defineTable({
    propertyId: v.id("properties"),
    bedId: v.string(),
    status: vTenantStatus,
    tenant: vTenant,
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("users")),
  }).index("by_property_bed", ["propertyId", "bedId"]),

  /**
   * One daily to-do list per property (convex/todos.ts). Any of the
   * property's wardens/managers, or a master admin, can change it. Item ids
   * stay the same when an item is renamed or moved, so answers keep matching.
   */
  todoLists: defineTable({
    propertyId: v.id("properties"),
    /** Categories (e.g. "Security"), each with its sub-tasks. Answers are per sub-task. */
    categories: v.optional(
      v.array(
        v.object({
          id: v.string(),
          name: v.string(),
          items: v.array(v.object({ id: v.string(), text: v.string() })),
        }),
      ),
    ),
    /** Lists saved before categories existed: shown as one "General" category until next saved. */
    items: v.optional(v.array(v.object({ id: v.string(), text: v.string() }))),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("users")),
  }).index("by_property", ["propertyId"]),

  /** Each day's answer to each to-do (India date). One per property + date + item. */
  todoAnswers: defineTable({
    propertyId: v.id("properties"),
    date: v.string(), // "2026-12-05"
    itemId: v.string(),
    /** The sub-task's wording and category when answered, so history still reads after the list changes. */
    itemText: v.optional(v.string()),
    categoryName: v.optional(v.string()),
    done: v.boolean(),
    note: v.optional(v.string()), // why not, when done is false
    answeredBy: v.id("users"),
    answeredAt: v.number(),
  }).index("by_property_date_item", ["propertyId", "date", "itemId"]),

  /** A property's common areas for housekeeping (rooms come from the bed board). Absent: the defaults. */
  housekeepingAreas: defineTable({
    propertyId: v.id("properties"),
    areas: v.array(v.object({ id: v.string(), name: v.string() })),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("users")),
  }).index("by_property", ["propertyId"]),

  /**
   * Which housekeeping categories are being done at a property on a day
   * (chosen by a warden/manager or admin). Only these can be ticked that day.
   * One row per property + date.
   */
  housekeepingPlans: defineTable({
    propertyId: v.id("properties"),
    date: v.string(),
    categories: v.array(vHousekeepingCategory),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  }).index("by_property_date", ["propertyId", "date"]),

  /**
   * Housekeeping done: one row per property + date + place + category.
   * A place is "room:<number>" or "area:<id>". No row: not done.
   */
  housekeepingMarks: defineTable({
    propertyId: v.id("properties"),
    date: v.string(),
    place: v.string(),
    category: vHousekeepingCategory,
    by: v.id("users"),
    at: v.number(),
  })
    .index("by_property_date_place", ["propertyId", "date", "place", "category"])
    .index("by_property_category_place_date", ["propertyId", "category", "place", "date"]),

  // Failed sign-in attempts per phone number (registered or not), and the
  // 15-minute lock after too many.
  authAttemptLimits: defineTable({
    key: v.string(), // "fail:+919876543210"
    windowStart: v.number(), // when the first failure of the current count happened
    count: v.number(),
    lockedUntil: v.optional(v.number()),
  }).index("by_key", ["key"]),

  // Append-only: sign-ins, failed sign-ins, tool launches and admin changes.
  // Never store passwords, tickets or keys here.
  activityLog: defineTable({
    type: vActivityType,
    /** Who did it (absent for failed sign-ins and the seed script). */
    actorId: v.optional(v.id("users")),
    actorName: v.optional(v.string()),
    /** The person it's about (added, deactivated, reset, type changed...). */
    targetId: v.optional(v.id("users")),
    targetName: v.optional(v.string()),
    /** The number typed at sign-in, or the target's number. */
    phone: v.optional(v.string()),
    toolId: v.optional(v.string()),
    /** Short, plain detail such as "resident → warden" or a property's name. Never secrets. */
    detail: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_createdAt", ["createdAt"])
    .index("by_type_createdAt", ["type", "createdAt"]),

  // The public website's content: one row, edited by master admins (convex/website.ts).
  websiteContent: defineTable({
    content: vWebsiteContent,
    /** Goes up by one on every save. */
    version: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  }),
});
