"use client";

import { formatInTimeZone } from "date-fns-tz";
import { ListChecks } from "lucide-react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMe } from "@/components/app/session";
import { TodoHistoryView } from "@/components/daily/todo-history";
import { Field } from "@/components/ui/field";
import { inputClasses } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeader } from "@/components/ui/page-header";
import { LoadingState } from "@/components/ui/skeleton";
import { EmptyState, NotAuthorizedState } from "@/components/ui/states";
import { useQuery } from "@/lib/convex";
import { TIMEZONE } from "@/lib/format";
import { cn } from "@/lib/utils";

const REMEMBER = "hub-todo-history-property";
const SPANS = [7, 14, 31] as const;

const todayInIndia = () => formatInTimeZone(new Date(), TIMEZONE, "yyyy-MM-dd");
const daysBefore = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** Past answers to the daily to-dos, per property. Master admins only. */
export default function TodoHistoryPage() {
  const me = useMe();
  if (me === undefined || me === null) return <LoadingState />;
  if (me.profileType !== "admin") {
    return <NotAuthorizedState description="To-do history is for master admins." />;
  }
  return <TodoHistory />;
}

function TodoHistory() {
  const places = useQuery(api.bedBoard.places, {});
  const [today] = useState(todayInIndia);
  const [to, setTo] = useState(today);
  const [span, setSpan] = useState<(typeof SPANS)[number]>(7);
  const [chosen, setChosen] = useState<Id<"properties"> | null>(() => {
    try {
      return typeof window === "undefined" ? null : (localStorage.getItem(REMEMBER) as Id<"properties"> | null);
    } catch {
      return null;
    }
  });
  const properties = places?.properties ?? [];
  const current = properties.find((p) => p.propertyId === chosen) ?? properties[0];
  const end = /^\d{4}-\d{2}-\d{2}$/.test(to) && to <= today ? to : today;
  const data = useQuery(
    api.todos.history,
    current ? { propertyId: current.propertyId, from: daysBefore(end, span - 1), to: end } : "skip",
  );

  if (places === undefined) return <LoadingState />;
  const header = (
    <PageHeader
      title="To-do history"
      description="What was done on each day, sub-task by sub-task, with the note for every No. Dates are India time."
    />
  );
  if (current === undefined) {
    return (
      <>
        {header}
        <EmptyState icon={ListChecks} title="No properties yet" description="Add a property on the Properties page first." />
      </>
    );
  }
  const choose = (id: Id<"properties">) => {
    setChosen(id);
    try {
      localStorage.setItem(REMEMBER, id);
    } catch {
      // Not remembered; fine.
    }
  };
  return (
    <>
      {header}
      <div className="grid gap-3 sm:grid-cols-3">
        {properties.length > 1 ? (
          <Field id="history-property" label="Property">
            {(p) => (
              <NativeSelect {...p} value={current.propertyId} onChange={(e) => choose(e.target.value as Id<"properties">)}>
                {properties.map((x) => (
                  <option key={x.propertyId} value={x.propertyId}>
                    {x.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        ) : null}
        <Field id="history-span" label="Show">
          {(p) => (
            <NativeSelect {...p} value={span} onChange={(e) => setSpan(Number(e.target.value) as (typeof SPANS)[number])}>
              {SPANS.map((n) => (
                <option key={n} value={n}>
                  {n} days
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Field id="history-to" label="Up to">
          {(p) => (
            <input
              {...p}
              type="date"
              max={today}
              value={end}
              onChange={(e) => setTo(e.target.value || today)}
              className={cn(inputClasses)}
            />
          )}
        </Field>
      </div>
      {data === undefined ? <LoadingState /> : <TodoHistoryView data={data} />}
    </>
  );
}
