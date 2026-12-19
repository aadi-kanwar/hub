import { v } from "convex/values";
import { logActivity } from "./lib/activity";
import { appError } from "./lib/errors";
import { adminMutation, viewerQuery } from "./lib/functions";
import { profileTypeOf } from "./lib/profiles";
import { vWebsiteContent, websiteContentProblem } from "./lib/websiteContent";

/**
 * Content for the public website (livoza.org). Anyone can read it: it's what
 * the website shows. Only an active master admin can change it, and every
 * change is logged.
 *
 * Saves carry the version they started from, so one admin can't silently
 * overwrite another's newer edit.
 */

/** The website's content, or null before the first save (the website then uses its built-in copy). */
export const content = viewerQuery({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db.query("websiteContent").first();
    if (row === null) return null;
    return { content: row.content, version: row.version, updatedAt: row.updatedAt };
  },
});

/** Whether the signed-in person may edit the website. Never throws, so the website can show the right screen. */
export const editorStatus = viewerQuery({
  args: {},
  handler: async (ctx) => {
    const viewer = ctx.viewer;
    if (viewer === null) return { status: "signed_out" as const };
    if (viewer.user.status !== "active") return { status: "disabled" as const };
    if (viewer.user.mustChangePassword) return { status: "change_password" as const };
    if (profileTypeOf(viewer.user) !== "admin") return { status: "not_admin" as const };
    return { status: "admin" as const, name: viewer.user.name ?? "" };
  },
});

export const save = adminMutation({
  args: {
    content: vWebsiteContent,
    /** The version the edit started from: 0 if there was none yet. */
    baseVersion: v.number(),
  },
  handler: async (ctx, { content, baseVersion }) => {
    const problem = websiteContentProblem(content);
    if (problem !== null) throw appError("INVALID_INPUT", problem);
    const row = await ctx.db.query("websiteContent").first();
    const current = row?.version ?? 0;
    if (baseVersion !== current) {
      throw appError("CONFLICT", "Someone else changed the website since you opened this page. Open it again to see their change.");
    }
    const now = Date.now();
    const next = { content, version: current + 1, updatedAt: now, updatedBy: ctx.admin.userId };
    if (row === null) await ctx.db.insert("websiteContent", next);
    else await ctx.db.replace(row._id, next);
    await logActivity(ctx, { type: "website_changed", actor: ctx.admin.user, detail: `version ${current + 1}` });
    return { version: current + 1 };
  },
});
