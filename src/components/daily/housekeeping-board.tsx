"use client";

import { useMutation } from "convex/react";
import { formatInTimeZone } from "date-fns-tz";
import { Check, ListPlus, Plus, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  AREA_LIMITS,
  areaPlace,
  HOUSEKEEPING_CATEGORIES,
  HOUSEKEEPING_LABELS,
  roomPlace,
  type HousekeepingCategory,
} from "@convex/lib/dailyOps";
import { ROOM_TYPE_LABELS } from "@convex/lib/bedBoard";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { inputClasses } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { LoadingState } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { toast } from "@/components/ui/toaster";
import { useQuery } from "@/lib/convex";
import { friendlyError } from "@/lib/errors";
import { TIMEZONE } from "@/lib/format";
import { cn } from "@/lib/utils";

const todayIso = () => formatInTimeZone(new Date(), TIMEZONE, "yyyy-MM-dd");
const shift = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const shortDate = (iso: string) => {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
};
const key = (place: string, category: HousekeepingCategory) =>
  `${place}|${category}`;

type Row = { place: string; label: string; sub?: string };
type Group = { title: string; rows: Row[] };

export type Places = FunctionReturnType<typeof api.housekeeping.places>;
export type Day = FunctionReturnType<typeof api.housekeeping.day>;

/** One property's housekeeping for one day: a tick per place and category. */
export function HousekeepingBoard({
  propertyId,
  isAdmin,
}: {
  propertyId: Id<"properties">;
  isAdmin: boolean;
}) {
  const [date, setDate] = useState(todayIso);
  const places = useQuery(api.housekeeping.places, { propertyId });
  const day = useQuery(api.housekeeping.day, { propertyId, date });
  if (places === undefined || day === undefined)
    return <LoadingState rows={4} />;
  return (
    <HousekeepingView
      propertyId={propertyId}
      isAdmin={isAdmin}
      date={date}
      setDate={setDate}
      places={places}
      day={day}
    />
  );
}

/** The board for data already loaded (also used by previews). */
export function HousekeepingView({
  propertyId,
  isAdmin,
  date,
  setDate,
  places,
  day,
}: {
  propertyId: Id<"properties">;
  isAdmin: boolean;
  date: string;
  setDate: (iso: string) => void;
  places: Places;
  day: Day;
}) {
  const today = todayIso();
  const mark = useMutation(api.housekeeping.mark);
  const setPlan = useMutation(api.housekeeping.setPlan);
  // Ticks and the day's choice shown at once, before the backend confirms.
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [pendingPlan, setPendingPlan] = useState<HousekeepingCategory[] | null>(
    null,
  );
  const [confirmDrop, setConfirmDrop] = useState<HousekeepingCategory | null>(
    null,
  );
  const [editingAreas, setEditingAreas] = useState(false);
  /** The categories being done this day; only these columns are shown and can be ticked. */
  const cats = pendingPlan ?? day.planned;

  const done = new Map(day.marks.map((m) => [key(m.place, m.category), m]));
  const isDone = (place: string, c: HousekeepingCategory) =>
    pending[key(place, c)] ?? done.has(key(place, c));
  const groups: Group[] = [
    ...places.floors
      .filter((f) => f.rooms.length > 0)
      .map((f) => ({
        title: f.name,
        rows: f.rooms.map((r) => ({
          place: roomPlace(r.no),
          label: r.no,
          sub: ROOM_TYPE_LABELS[r.type as 1],
        })),
      })),
    {
      title: "Common areas",
      rows: places.areas.map((a) => ({
        place: areaPlace(a.id),
        label: a.name,
      })),
    },
  ];
  const allRows = groups.flatMap((g) => g.rows);
  const canMark = day.canMark;

  const send = async (
    rowPlaces: string[],
    categories: HousekeepingCategory[],
    value: boolean,
  ) => {
    const changes: Record<string, boolean> = {};
    for (const p of rowPlaces)
      for (const c of categories) changes[key(p, c)] = value;
    setPending((cur) => ({ ...cur, ...changes }));
    try {
      await mark({
        propertyId,
        date,
        places: rowPlaces,
        categories,
        done: value,
      });
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setPending((cur) => {
        const next = { ...cur };
        for (const k of Object.keys(changes)) delete next[k];
        return next;
      });
    }
  };

  const countDone = (c: HousekeepingCategory) =>
    allRows.filter((r) => isDone(r.place, c)).length;

  const changePlan = async (next: HousekeepingCategory[]) => {
    const ordered = HOUSEKEEPING_CATEGORIES.filter((c) => next.includes(c));
    setPendingPlan(ordered);
    setConfirmDrop(null);
    try {
      await setPlan({ propertyId, date, categories: ordered });
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setPendingPlan(null);
    }
  };
  const togglePlan = (c: HousekeepingCategory) => {
    if (!cats.includes(c)) return changePlan([...cats, c]);
    // Taking a category off clears its ticks for the day, so ask first if there are any.
    if (countDone(c) > 0) return setConfirmDrop(c);
    return changePlan(cats.filter((x) => x !== c));
  };
  const lastDeep = (place: string) => {
    const d = day.lastDeep[place];
    if (!d) return "Deep clean: never";
    return d === date ? "Deep-cleaned this day" : `Deep clean: ${shortDate(d)}`;
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div
          role="group"
          aria-label="Day"
          className="flex flex-wrap gap-1 rounded-md border border-border bg-surface p-1"
        >
          {[
            { iso: today, label: "Today" },
            { iso: shift(today, -1), label: "Yesterday" },
          ].map((d) => (
            <button
              key={d.iso}
              type="button"
              aria-pressed={date === d.iso}
              onClick={() => setDate(d.iso)}
              className={cn(
                "min-h-9 rounded-sm px-3 text-sm",
                date === d.iso
                  ? "bg-inverse text-white"
                  : "text-foreground-secondary hover:bg-subtle",
              )}
            >
              {d.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-foreground-secondary">
          Or pick a day
          <input
            type="date"
            className={cn(inputClasses, "h-10 w-auto")}
            max={today}
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
        </label>
        <Button
          variant="secondary"
          className="sm:ml-auto"
          onClick={() => setEditingAreas(true)}
        >
          <Icon icon={ListPlus} />
          Common areas
        </Button>
      </div>

      {!canMark ? (
        <Banner tone="info">
          This day can only be viewed. Today and yesterday can be marked.
        </Banner>
      ) : null}
      {!places.hasBoard ? (
        <Banner tone="info">
          Rooms come from the bed board, which isn&apos;t set up for this
          property yet.{" "}
          {isAdmin ? (
            <Link href="/beds" className="font-medium underline">
              Set it up on the Beds page.
            </Link>
          ) : (
            "Ask your admin to set it up."
          )}
        </Banner>
      ) : null}

      <section aria-labelledby="hk-plan" className="flex flex-col gap-2">
        <h2 id="hk-plan" className="text-sm font-semibold">
          {date === today
            ? "What's being done today"
            : "What was done this day"}
          {canMark ? (
            <span className="font-normal text-foreground-secondary">
              {" "}
              · tap to choose
            </span>
          ) : null}
        </h2>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {HOUSEKEEPING_CATEGORIES.map((c) => {
            const on = cats.includes(c);
            const content = (
              <>
                <span className="flex items-center gap-1.5 text-xs font-medium sm:text-sm">
                  <Icon icon={on ? Check : Plus} className="size-3.5" />
                  {HOUSEKEEPING_LABELS[c]}
                </span>
                <span className="text-xs tabular-nums sm:text-sm">
                  {on ? `${countDone(c)} of ${allRows.length}` : "Not today"}
                </span>
              </>
            );
            const classes = cn(
              "flex h-full w-full flex-col items-start gap-0.5 rounded-md border p-2 text-left sm:gap-1 sm:p-3",
              on
                ? "border-primary bg-primary-subtle text-primary-text"
                : "border-dashed border-border-strong bg-surface text-foreground-secondary",
            );
            return (
              <li key={c}>
                {canMark ? (
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => togglePlan(c)}
                    className={cn(classes, "hover:bg-subtle")}
                  >
                    {content}
                  </button>
                ) : (
                  <div className={classes}>{content}</div>
                )}
              </li>
            );
          })}
        </ul>
        {confirmDrop ? (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-md border border-danger-border bg-danger-subtle p-3 text-sm sm:flex-row sm:items-center"
          >
            <p className="flex-1">
              Take {HOUSEKEEPING_LABELS[confirmDrop]} off this day? Its{" "}
              {countDone(confirmDrop)}{" "}
              {countDone(confirmDrop) === 1 ? "tick" : "ticks"} will be cleared.
            </p>
            <div className="flex gap-2">
              <Button
                variant="destructive"
                onClick={() =>
                  changePlan(cats.filter((x) => x !== confirmDrop))
                }
              >
                Take it off
              </Button>
              <Button variant="secondary" onClick={() => setConfirmDrop(null)}>
                Keep it
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      {cats.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title={canMark ? "Choose what's being done" : "Nothing recorded"}
          description={
            canMark
              ? "Tap the jobs above that are happening this day (for example Sweep and Washroom). Then tick them off room by room."
              : "No housekeeping was chosen or ticked on this day."
          }
        />
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-md border border-border bg-surface">
          <table className="min-w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th
                  scope="col"
                  className="sticky top-0 left-0 z-30 border-r border-b border-border bg-subtle px-3 py-2 text-left font-semibold"
                >
                  Room or area
                </th>
                {cats.map((c) => {
                  const all =
                    allRows.length > 0 &&
                    allRows.every((r) => isDone(r.place, c));
                  return (
                    <th
                      key={c}
                      scope="col"
                      className="sticky top-0 z-20 border-b border-border bg-subtle px-2 py-2 text-center font-semibold"
                    >
                      <span className="block whitespace-nowrap">
                        {HOUSEKEEPING_LABELS[c]}
                      </span>
                      {canMark && allRows.length > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            send(
                              allRows.map((r) => r.place),
                              [c],
                              !all,
                            )
                          }
                          className="mt-1 text-xs font-normal whitespace-nowrap text-primary-text underline"
                        >
                          {all ? "Clear all" : "Mark all"}
                        </button>
                      ) : null}
                    </th>
                  );
                })}
                <th
                  scope="col"
                  className="sticky top-0 z-20 border-b border-border bg-subtle px-2 py-2 font-semibold"
                >
                  <span className="sr-only">Whole row</span>
                </th>
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.title}>
                <tr>
                  <th
                    scope="colgroup"
                    colSpan={cats.length + 2}
                    className="sticky left-0 border-b border-border bg-background px-3 py-2 text-left font-serif text-base font-normal tracking-tight"
                  >
                    {g.title}
                  </th>
                </tr>
                {g.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={cats.length + 2}
                      className="border-b border-border px-3 py-2 text-foreground-secondary"
                    >
                      No common areas. Add some with Common areas.
                    </td>
                  </tr>
                ) : null}
                {g.rows.map((r) => {
                  const rowDone = cats.every((c) => isDone(r.place, c));
                  return (
                    <tr key={r.place}>
                      <th
                        scope="row"
                        className="sticky left-0 z-10 border-r border-b border-border bg-surface px-3 py-1.5 text-left font-normal"
                      >
                        <span className="block font-semibold tabular-nums">
                          {r.label}
                        </span>
                        <span className="block text-xs whitespace-nowrap text-foreground-secondary">
                          {r.sub ? `${r.sub} · ` : ""}
                          {lastDeep(r.place)}
                        </span>
                      </th>
                      {cats.map((c) => {
                        const on = isDone(r.place, c);
                        const m = done.get(key(r.place, c));
                        return (
                          <td
                            key={c}
                            className="border-b border-border p-1 text-center"
                          >
                            <button
                              type="button"
                              aria-pressed={on}
                              aria-label={`${r.label}: ${HOUSEKEEPING_LABELS[c]}`}
                              title={
                                m
                                  ? `${m.byName}, ${formatInTimeZone(new Date(m.at), TIMEZONE, "h:mm a")}`
                                  : undefined
                              }
                              disabled={!canMark}
                              onClick={() => send([r.place], [c], !on)}
                              className={cn(
                                "mx-auto flex size-11 items-center justify-center rounded-md border transition-colors disabled:cursor-default",
                                on
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border-strong bg-surface text-transparent hover:bg-subtle hover:text-foreground-muted",
                              )}
                            >
                              <Icon icon={Check} />
                            </button>
                          </td>
                        );
                      })}
                      <td className="border-b border-border px-2 text-center">
                        {canMark ? (
                          <button
                            type="button"
                            onClick={() => send([r.place], cats, !rowDone)}
                            className="text-xs whitespace-nowrap text-primary-text underline"
                            aria-label={`${rowDone ? "Clear" : "Mark"} everything for ${r.label}`}
                          >
                            {rowDone ? "Clear row" : "All done"}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}
      <p className="text-xs text-foreground-secondary">
        Hover or long-press a tick to see who marked it and when.
      </p>

      {editingAreas ? (
        <AreasSheet
          propertyId={propertyId}
          areas={places.areas}
          onClose={() => setEditingAreas(false)}
        />
      ) : null}
    </div>
  );
}

/** Edit the property's common areas (shared by its wardens/managers). */
function AreasSheet({
  propertyId,
  areas: initial,
  onClose,
}: {
  propertyId: Id<"properties">;
  areas: { id: string; name: string }[];
  onClose: () => void;
}) {
  const save = useMutation(api.housekeeping.saveAreas);
  const [areas, setAreas] = useState<{ id?: string; name: string }[]>(() =>
    initial.map((a) => ({ ...a })),
  );
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const pending = newName.trim();
    const list = pending ? [...areas, { name: pending }] : areas;
    if (list.some((a) => a.name.trim() === ""))
      return setError("An area needs a name. Remove it or type one.");
    setBusy(true);
    setError(null);
    try {
      await save({
        propertyId,
        areas: list.map((a) => ({ id: a.id, name: a.name.trim() })),
      });
      toast.success("Common areas saved");
      onClose();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => !open && onClose()}
      title="Common areas"
      description="Places other than rooms that are cleaned, such as the corridor or kitchen. Shared by all the property's wardens/managers."
      footer={
        <>
          <Button loading={busy} onClick={submit}>
            Save areas
          </Button>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <ul className="flex flex-col gap-2">
          {areas.map((a, i) => (
            <li key={a.id ?? `new-${i}`} className="flex items-center gap-1.5">
              <label htmlFor={`area-${i}`} className="sr-only">
                Area {i + 1}
              </label>
              <input
                id={`area-${i}`}
                className={cn(inputClasses, "h-10 text-sm")}
                maxLength={AREA_LIMITS.name}
                value={a.name}
                onChange={(e) =>
                  setAreas(
                    areas.map((x, j) =>
                      j === i ? { ...x, name: e.target.value } : x,
                    ),
                  )
                }
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${a.name}`}
                onClick={() => setAreas(areas.filter((_, j) => j !== i))}
              >
                <Icon icon={X} />
              </Button>
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const name = newName.trim();
            if (!name) return;
            setAreas([...areas, { name }]);
            setNewName("");
          }}
        >
          <label htmlFor="area-new" className="sr-only">
            New area
          </label>
          <input
            id="area-new"
            className={cn(inputClasses, "h-11")}
            maxLength={AREA_LIMITS.name}
            placeholder="e.g. Terrace"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={newName.trim() === ""}
          >
            <Icon icon={Plus} />
            Add
          </Button>
        </form>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <p className="text-xs text-foreground-secondary">
          Renaming an area keeps its past ticks. Removing one hides it from the
          list.
        </p>
      </div>
    </Sheet>
  );
}
