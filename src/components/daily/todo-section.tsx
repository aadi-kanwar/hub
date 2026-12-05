"use client";

import { useMutation } from "convex/react";
import { formatInTimeZone } from "date-fns-tz";
import { ArrowDown, ArrowUp, ListChecks, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { TODO_LIMITS } from "@convex/lib/dailyOps";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { Icon } from "@/components/ui/icon";
import { inputClasses } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { LoadingState } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { toast } from "@/components/ui/toaster";
import { YesNoToggle } from "@/components/ui/yes-no-toggle";
import { useQuery } from "@/lib/convex";
import { friendlyError } from "@/lib/errors";
import { TIMEZONE } from "@/lib/format";
import { cn } from "@/lib/utils";

type Day = FunctionReturnType<typeof api.todos.forDay>;
type PropertyTodos = Day["properties"][number];
type Item = PropertyTodos["items"][number];

const time = (ms: number) => formatInTimeZone(new Date(ms), TIMEZONE, "h:mm a");

/** Today's to-dos for every property this person manages, on the dashboard. */
export function TodoSection() {
  const day = useQuery(api.todos.forDay, {});
  return <TodoSectionView day={day} />;
}

/** The section for data already loaded (undefined while loading; also used by previews). */
export function TodoSectionView({ day }: { day: Day | undefined }) {
  const all = day?.properties.flatMap((p) => p.items) ?? [];
  const done = all.filter((i) => i.answer?.done === true).length;
  return (
    <CollapsibleSection
      title="Daily to-dos"
      storageKey="todos"
      summary={
        day && all.length > 0
          ? `${done} of ${all.length} done today`
          : undefined
      }
    >
      {day === undefined ? (
        <LoadingState rows={2} />
      ) : day.properties.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="No properties yet"
          description="To-dos appear here once you manage a property."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {day.properties.map((p) => (
            <PropertyCard
              key={p.propertyId}
              property={p}
              canEdit={day.canEditLists}
            />
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
}

function PropertyCard({
  property,
  canEdit,
}: {
  property: PropertyTodos;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const done = property.items.filter((i) => i.answer?.done === true).length;
  const missed = property.items.filter((i) => i.answer?.done === false).length;
  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col">
            <h3 className="font-semibold">{property.name}</h3>
            <p className="text-sm text-foreground-secondary">
              {property.items.length === 0
                ? "No to-dos yet"
                : `${done} of ${property.items.length} done${missed > 0 ? `, ${missed} not done` : ""}`}
            </p>
          </div>
          {/* Only admins change the list; wardens answer it. */}
          {canEdit ? (
            <Button variant="ghost" onClick={() => setEditing(true)}>
              <Icon icon={Pencil} />
              Edit list
            </Button>
          ) : null}
        </div>
        {property.items.length > 0 ? (
          <div
            role="progressbar"
            aria-label={`${property.name}: to-dos done`}
            aria-valuemin={0}
            aria-valuemax={property.items.length}
            aria-valuenow={done}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${(done / property.items.length) * 100}%` }}
            />
          </div>
        ) : null}
        {property.items.length === 0 ? (
          <p className="text-sm text-foreground-secondary">
            {canEdit
              ? "Add the things to check every day, like “Water tank checked” or “Main gate locked by 11 PM”."
              : "Your admin hasn't added daily to-dos for this property yet."}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {property.items.map((item) => (
              <TodoRow
                key={item.id}
                propertyId={property.propertyId}
                item={item}
              />
            ))}
          </ul>
        )}
      </CardBody>
      {editing && canEdit ? (
        <ListSheet property={property} onClose={() => setEditing(false)} />
      ) : null}
    </Card>
  );
}

function TodoRow({
  propertyId,
  item,
}: {
  propertyId: Id<"properties">;
  item: Item;
}) {
  const answer = useMutation(api.todos.answer);
  const [note, setNote] = useState(item.answer?.note ?? "");
  const [busy, setBusy] = useState(false);
  const value = item.answer ? (item.answer.done ? "yes" : "no") : null;

  const send = async (done: boolean, noteText?: string) => {
    setBusy(true);
    try {
      await answer({
        propertyId,
        itemId: item.id,
        done,
        note: done ? undefined : noteText,
      });
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span
            className={cn(
              "text-sm",
              item.answer?.done && "text-foreground-secondary",
            )}
          >
            {item.text}
          </span>
          {item.answer ? (
            <span className="text-xs text-foreground-muted">
              {item.answer.byName}, {time(item.answer.at)}
            </span>
          ) : null}
        </div>
        <YesNoToggle
          compact
          label={`${item.text}: done?`}
          value={value}
          disabled={busy}
          onChange={(v) => send(v === "yes", note)}
        />
      </div>
      {value === "no" ? (
        <div>
          <label htmlFor={`note-${item.id}`} className="sr-only">
            Why not? ({item.text})
          </label>
          <input
            id={`note-${item.id}`}
            className={cn(inputClasses, "h-9 text-sm")}
            placeholder="Why not? (optional)"
            maxLength={TODO_LIMITS.note}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => {
              if (note.trim() !== (item.answer?.note ?? ""))
                void send(false, note);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
          />
        </div>
      ) : null}
    </li>
  );
}

/** Edit a property's to-do list: add, rename, reorder, remove (admins only). */
function ListSheet({
  property,
  onClose,
}: {
  property: PropertyTodos;
  onClose: () => void;
}) {
  const save = useMutation(api.todos.saveList);
  const [items, setItems] = useState<{ id?: string; text: string }[]>(() =>
    property.items.map((i) => ({ id: i.id, text: i.text })),
  );
  const [newText, setNewText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const text = newText.trim();
    if (!text) return;
    if (items.length >= TODO_LIMITS.items)
      return setError(`At most ${TODO_LIMITS.items} to-dos.`);
    setItems([...items, { text }]);
    setNewText("");
    setError(null);
  };
  const move = (i: number, by: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setItems(next);
  };
  const submit = async () => {
    const pending = newText.trim();
    const list = pending ? [...items, { text: pending }] : items;
    if (list.some((i) => i.text.trim() === ""))
      return setError("A to-do can't be empty. Remove it or type something.");
    setBusy(true);
    setError(null);
    try {
      await save({
        propertyId: property.propertyId,
        items: list.map((i) => ({ id: i.id, text: i.text.trim() })),
      });
      toast.success(`${property.name}'s to-do list saved`);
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
      title={`${property.name}: daily to-dos`}
      description="One list for the property. Its wardens/managers answer it every day; only admins change it. Each day starts with every item unanswered."
      footer={
        <>
          <Button loading={busy} onClick={submit}>
            Save list
          </Button>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {items.length === 0 ? (
          <p className="text-sm text-foreground-secondary">
            No to-dos yet. Add the first one below.
          </p>
        ) : null}
        <ol className="flex flex-col gap-2">
          {items.map((item, i) => (
            <li
              key={item.id ?? `new-${i}`}
              className="flex items-center gap-1.5"
            >
              <label htmlFor={`todo-${i}`} className="sr-only">
                To-do {i + 1}
              </label>
              <input
                id={`todo-${i}`}
                className={cn(inputClasses, "h-10 text-sm")}
                maxLength={TODO_LIMITS.text}
                value={item.text}
                onChange={(e) =>
                  setItems(
                    items.map((x, j) =>
                      j === i ? { ...x, text: e.target.value } : x,
                    ),
                  )
                }
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Move "${item.text}" up`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <Icon icon={ArrowUp} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Move "${item.text}" down`}
                disabled={i === items.length - 1}
                onClick={() => move(i, 1)}
              >
                <Icon icon={ArrowDown} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove "${item.text}"`}
                onClick={() => setItems(items.filter((_, j) => j !== i))}
              >
                <Icon icon={X} />
              </Button>
            </li>
          ))}
        </ol>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <label htmlFor="todo-new" className="sr-only">
            New to-do
          </label>
          <input
            id="todo-new"
            className={cn(inputClasses, "h-11")}
            maxLength={TODO_LIMITS.text}
            placeholder="e.g. Water tank checked"
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={newText.trim() === ""}
          >
            <Icon icon={Plus} />
            Add
          </Button>
        </form>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <p className="text-xs text-foreground-secondary">
          Renaming or moving an item keeps today&apos;s answer. Removing one
          keeps its past answers in the records.
        </p>
      </div>
    </Sheet>
  );
}
