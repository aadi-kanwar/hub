"use client";

import { formatInTimeZone } from "date-fns-tz";
import { Check, ListChecks, Minus, X } from "lucide-react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import { EmptyState } from "@/components/ui/states";
import { TIMEZONE } from "@/lib/format";
import { cn } from "@/lib/utils";

export type History = FunctionReturnType<typeof api.todos.history>;
type Row = { id: string; text: string; cells: History["categories"][number]["items"][number]["cells"] };
type Group = { key: string; name: string; rows: Row[] };

const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
const weekday = (day: string) => formatInTimeZone(asDate(day), "UTC", "EEE");
const shortDay = (day: string) => formatInTimeZone(asDate(day), "UTC", "d MMM");
const longDay = (day: string) => formatInTimeZone(asDate(day), "UTC", "EEE d MMM yyyy");
const time = (ms: number) => formatInTimeZone(new Date(ms), TIMEZONE, "h:mm a");

/** One property's to-do answers over a span of days: a grid, then every No with its note. */
export function TodoHistoryView({ data }: { data: History }) {
  // Newest day first, so the latest is in view on a phone without scrolling sideways.
  const order = data.days.map((_, i) => i).reverse();
  const groups: Group[] = data.categories
    .filter((c) => c.items.length > 0)
    .map((c) => ({ key: c.id, name: c.name, rows: c.items }));
  if (data.removed.length > 0) {
    groups.push({
      key: "removed",
      name: "No longer on the list",
      rows: data.removed.map((r) => ({
        id: r.id,
        text: r.categoryName ? `${r.text} (${r.categoryName})` : r.text,
        cells: r.cells,
      })),
    });
  }
  const current = data.categories.flatMap((c) => c.items);
  if (groups.length === 0) {
    return (
      <EmptyState
        icon={ListChecks}
        title="Nothing to show"
        description={`${data.name} has no to-do list yet, and nothing was answered in these days.`}
      />
    );
  }

  const misses = groups
    .flatMap((g) =>
      g.rows.flatMap((row) =>
        row.cells.flatMap((cell, i) =>
          cell && !cell.done ? [{ day: data.days[i], group: g.name, text: row.text, ...cell }] : [],
        ),
      ),
    )
    .sort((a, b) => b.day.localeCompare(a.day) || a.at - b.at);

  return (
    <div className="flex flex-col gap-6">
      <div className="w-full overflow-x-auto rounded-md border border-border bg-surface">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">
            Daily to-dos for {data.name}, {longDay(data.from)} to {longDay(data.to)}
          </caption>
          <thead className="border-b border-border bg-subtle">
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-10 min-w-44 bg-subtle px-3 py-2 text-left text-xs font-medium text-foreground-secondary"
              >
                Sub-task
              </th>
              {order.map((i) => {
                const day = data.days[i];
                return (
                  <th
                    key={day}
                    scope="col"
                    className={cn(
                      "min-w-14 px-1.5 py-2 text-center text-xs font-medium whitespace-nowrap text-foreground-secondary",
                      day === data.today && "text-primary-text",
                    )}
                  >
                    <span className="block">{day === data.today ? "Today" : weekday(day)}</span>
                    <span className="block font-normal">{shortDay(day)}</span>
                  </th>
                );
              })}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.key} className="divide-y divide-border border-b border-border last:border-b-0">
              <tr className="bg-subtle/60">
                <th
                  scope="colgroup"
                  colSpan={order.length + 1}
                  className="sticky left-0 px-3 pt-3 pb-1 text-left text-xs font-semibold tracking-wide text-foreground-secondary uppercase"
                >
                  {g.name}
                </th>
              </tr>
              {g.rows.map((row) => (
                <tr key={row.id}>
                  <th
                    scope="row"
                    className={cn(
                      "sticky left-0 z-10 bg-surface px-3 py-2 text-left font-normal",
                      g.key === "removed" && "text-foreground-secondary",
                    )}
                  >
                    {row.text}
                  </th>
                  {order.map((i) => (
                    <td key={data.days[i]} className="px-1.5 py-2 text-center">
                      <Mark cell={row.cells[i]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
          {current.length > 0 ? (
            <tfoot className="border-t border-border-strong bg-subtle">
              <tr>
                <th scope="row" className="sticky left-0 z-10 bg-subtle px-3 py-2 text-left text-xs font-medium">
                  Done (of {current.length})
                </th>
                {order.map((i) => {
                  const yes = current.filter((r) => r.cells[i]?.done === true).length;
                  const answered = current.filter((r) => r.cells[i] !== null).length;
                  return (
                    <td
                      key={data.days[i]}
                      className={cn(
                        "px-1.5 py-2 text-center text-xs font-medium tabular-nums",
                        answered === 0
                          ? "text-foreground-muted"
                          : yes === current.length
                            ? "text-success"
                            : "text-foreground",
                      )}
                    >
                      {answered === 0 ? "–" : yes}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <p className="-mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-secondary">
        <span className="inline-flex items-center gap-1">
          <Mark cell={{ done: true, note: null, byName: "", at: 0 }} decorative /> Yes
        </span>
        <span className="inline-flex items-center gap-1">
          <Mark cell={{ done: false, note: null, byName: "", at: 0 }} decorative /> No
        </span>
        <span className="inline-flex items-center gap-1">
          <Mark cell={null} decorative /> Not answered
        </span>
        <span>Hover over a mark to see who answered. Every No is listed below.</span>
      </p>

      <section aria-labelledby="misses" className="flex flex-col gap-3">
        <h2 id="misses" className="font-semibold">
          Not done {misses.length > 0 ? <span className="font-normal text-foreground-secondary">({misses.length})</span> : null}
        </h2>
        {misses.length === 0 ? (
          <p className="text-sm text-foreground-secondary">Nothing was marked No in these days.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
                {misses.map((m) => (
                  <li key={`${m.day}-${m.group}-${m.text}`} className="flex flex-col gap-0.5 px-4 py-3">
                    <span className="text-xs text-foreground-secondary">
                      {longDay(m.day)} · {m.group}
                    </span>
                    <span className="font-medium">{m.text}</span>
                    {m.note ? <span className="text-sm">“{m.note}”</span> : (
                      <span className="text-sm text-foreground-muted">No note</span>
                    )}
                    <span className="text-xs text-foreground-muted">
                      {m.byName}, {time(m.at)}
                    </span>
                  </li>
                ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** A Yes / No / blank mark, with who answered and the note on hover and for screen readers. */
function Mark({ cell, decorative = false }: { cell: Row["cells"][number]; decorative?: boolean }) {
  const label =
    cell === null
      ? "Not answered"
      : `${cell.done ? "Yes" : "No"}${cell.note ? `: ${cell.note}` : ""}. ${cell.byName}, ${time(cell.at)}`;
  const Glyph = cell === null ? Minus : cell.done ? Check : X;
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
      title={decorative ? undefined : label}
      className={cn(
        "relative inline-flex size-7 items-center justify-center rounded-md",
        cell === null && "text-disabled",
        cell?.done === true && "bg-success-subtle text-success",
        cell?.done === false && "bg-danger-subtle text-danger-text",
        decorative && "size-5",
      )}
    >
      <Glyph className={decorative ? "size-3.5" : "size-4"} strokeWidth={2.5} />
      {cell && !cell.done && cell.note && !decorative ? (
        <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-danger ring-2 ring-surface" />
      ) : null}
    </span>
  );
}
