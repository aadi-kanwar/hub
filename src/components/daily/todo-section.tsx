"use client";

import { useMutation } from "convex/react";
import { formatInTimeZone } from "date-fns-tz";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ListChecks,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { TODO_LIMITS } from "@convex/lib/dailyOps";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import {
  CollapsibleSection,
  useRememberedOpen,
} from "@/components/ui/collapsible-section";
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
type Category = PropertyTodos["categories"][number];
type Item = Category["items"][number];

const itemsOf = (p: PropertyTodos) => p.categories.flatMap((c) => c.items);
const doneCount = (items: Item[]) =>
  items.filter((i) => i.answer?.done === true).length;

const time = (ms: number) => formatInTimeZone(new Date(ms), TIMEZONE, "h:mm a");

/** Today's to-dos for every property this person manages, on the dashboard. */
export function TodoSection() {
  const day = useQuery(api.todos.forDay, {});
  return <TodoSectionView day={day} />;
}

/** The section for data already loaded (undefined while loading; also used by previews). */
export function TodoSectionView({ day }: { day: Day | undefined }) {
  const all = day?.properties.flatMap(itemsOf) ?? [];
  const done = doneCount(all);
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
        <div className="grid items-start gap-4 lg:grid-cols-2">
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
  // Each card folds on its own; remembered per property on this device.
  const [open, toggle] = useRememberedOpen(`todos-${property.propertyId}`);
  const contentId = useId();
  const items = itemsOf(property);
  const done = doneCount(items);
  const missed = items.filter((i) => i.answer?.done === false).length;
  const shown = property.categories.filter((c) => c.items.length > 0);
  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 flex-1">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={contentId}
              onClick={toggle}
              className="flex min-h-11 w-full items-start gap-2 text-left"
            >
              <Icon
                icon={ChevronDown}
                className={cn(
                  "mt-0.5 shrink-0 text-foreground-secondary transition-transform",
                  open ? "" : "-rotate-90",
                )}
              />
              <span className="flex flex-col">
                <span className="font-semibold">{property.name}</span>
                <span className="text-sm font-normal text-foreground-secondary">
                  {items.length === 0
                    ? "No to-dos yet"
                    : `${done} of ${items.length} done${missed > 0 ? `, ${missed} not done` : ""}`}
                </span>
              </span>
            </button>
          </h3>
          {/* Only admins change the list; wardens answer it. */}
          {canEdit ? (
            <Button variant="ghost" onClick={() => setEditing(true)}>
              <Icon icon={Pencil} />
              Edit list
            </Button>
          ) : null}
        </div>
        {items.length > 0 ? (
          <div
            role="progressbar"
            aria-label={`${property.name}: to-dos done`}
            aria-valuemin={0}
            aria-valuemax={items.length}
            aria-valuenow={done}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${(done / items.length) * 100}%` }}
            />
          </div>
        ) : null}
        <div id={contentId} hidden={!open}>
          {items.length === 0 ? (
            <p className="text-sm text-foreground-secondary">
              {canEdit
                ? "Add categories (like “Security” or “Kitchen”) and the tasks to check under each, every day."
                : "Your admin hasn't added daily to-dos for this property yet."}
            </p>
          ) : (
            <div className="flex flex-col gap-4">
              {shown.map((category) => (
                <section key={category.id} aria-label={category.name}>
                  <h4 className="flex items-baseline justify-between gap-2 border-b border-border pb-1 text-xs font-semibold tracking-wide text-foreground-secondary uppercase">
                    {category.name}
                    <span className="font-normal tracking-normal normal-case tabular-nums">
                      {doneCount(category.items)} of {category.items.length}
                    </span>
                  </h4>
                  <ul className="flex flex-col divide-y divide-border">
                    {category.items.map((item) => (
                      <TodoRow
                        key={item.id}
                        propertyId={property.propertyId}
                        item={item}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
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

type DraftCategory = {
  id?: string;
  name: string;
  items: { id?: string; text: string }[];
  /** The "add a sub-task" box under this category. */
  newText: string;
  /** Stable key for React while editing. */
  key: string;
};

let draftKey = 0;
const nextKey = () => `k${(draftKey += 1)}`;

/** Swaps entries i and i + by in a copy of `list`. */
function moved<T>(list: T[], i: number, by: -1 | 1): T[] {
  const next = [...list];
  [next[i], next[i + by]] = [next[i + by], next[i]];
  return next;
}

/**
 * Edit a property's to-do list (admins only): categories, each with its
 * sub-tasks. Add, rename, reorder or remove either.
 */
function ListSheet({
  property,
  onClose,
}: {
  property: PropertyTodos;
  onClose: () => void;
}) {
  const save = useMutation(api.todos.saveList);
  const [categories, setCategories] = useState<DraftCategory[]>(() =>
    property.categories.map((c) => ({
      id: c.id,
      name: c.name,
      items: c.items.map((i) => ({ id: i.id, text: i.text })),
      newText: "",
      key: nextKey(),
    })),
  );
  const [newCategory, setNewCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (ci: number, patch: Partial<DraftCategory>) =>
    setCategories(
      categories.map((c, j) => (j === ci ? { ...c, ...patch } : c)),
    );
  const total = categories.reduce((n, c) => n + c.items.length, 0);

  const addItem = (ci: number) => {
    const c = categories[ci];
    const text = c.newText.trim();
    if (!text) return;
    if (total >= TODO_LIMITS.items)
      return setError(`At most ${TODO_LIMITS.items} sub-tasks in all.`);
    update(ci, { items: [...c.items, { text }], newText: "" });
    setError(null);
  };
  const addCategory = () => {
    const name = newCategory.trim();
    if (!name) return;
    if (categories.length >= TODO_LIMITS.categories)
      return setError(`At most ${TODO_LIMITS.categories} categories.`);
    setCategories([
      ...categories,
      { name, items: [], newText: "", key: nextKey() },
    ]);
    setNewCategory("");
    setError(null);
  };

  const submit = async () => {
    // Text typed in an "add" box but not added yet still counts.
    const list = categories.map((c) => ({
      ...c,
      items: c.newText.trim()
        ? [...c.items, { text: c.newText.trim() }]
        : c.items,
    }));
    if (newCategory.trim())
      list.push({
        name: newCategory.trim(),
        items: [],
        newText: "",
        key: nextKey(),
      });
    if (list.some((c) => c.name.trim() === ""))
      return setError("Every category needs a name.");
    if (list.some((c) => c.items.some((i) => i.text.trim() === "")))
      return setError("A sub-task is empty. Remove it or type something.");
    setBusy(true);
    setError(null);
    try {
      await save({
        propertyId: property.propertyId,
        categories: list.map((c) => ({
          id: c.id,
          name: c.name.trim(),
          items: c.items.map((i) => ({ id: i.id, text: i.text.trim() })),
        })),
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
      description="Group the daily checks into categories, each with its sub-tasks. The property's wardens/managers answer every sub-task each day; only admins change the list."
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
        {categories.length === 0 ? (
          <p className="text-sm text-foreground-secondary">
            No categories yet. Add the first one below, for example
            &ldquo;Security&rdquo;, then its sub-tasks.
          </p>
        ) : null}
        <ol className="flex flex-col gap-3">
          {categories.map((c, ci) => (
            <li
              key={c.key}
              className="flex flex-col gap-2 rounded-md border border-border bg-subtle p-3"
            >
              <div className="flex items-center gap-1.5">
                <label htmlFor={`cat-${c.key}`} className="sr-only">
                  Category name
                </label>
                <input
                  id={`cat-${c.key}`}
                  className={cn(inputClasses, "h-10 font-semibold")}
                  maxLength={TODO_LIMITS.categoryName}
                  value={c.name}
                  onChange={(e) => update(ci, { name: e.target.value })}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move category ${c.name} up`}
                  disabled={ci === 0}
                  onClick={() => setCategories(moved(categories, ci, -1))}
                >
                  <Icon icon={ArrowUp} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move category ${c.name} down`}
                  disabled={ci === categories.length - 1}
                  onClick={() => setCategories(moved(categories, ci, 1))}
                >
                  <Icon icon={ArrowDown} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove category ${c.name} and its sub-tasks`}
                  onClick={() =>
                    setCategories(categories.filter((_, j) => j !== ci))
                  }
                >
                  <Icon icon={X} />
                </Button>
              </div>
              <ol className="flex flex-col gap-1.5 pl-3">
                {c.items.map((item, ii) => (
                  <li
                    key={item.id ?? `new-${ii}`}
                    className="flex items-center gap-1.5"
                  >
                    <label htmlFor={`item-${c.key}-${ii}`} className="sr-only">
                      {c.name}: sub-task {ii + 1}
                    </label>
                    <input
                      id={`item-${c.key}-${ii}`}
                      className={cn(inputClasses, "h-9 text-sm")}
                      maxLength={TODO_LIMITS.text}
                      value={item.text}
                      onChange={(e) =>
                        update(ci, {
                          items: c.items.map((x, j) =>
                            j === ii ? { ...x, text: e.target.value } : x,
                          ),
                        })
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Move "${item.text}" up`}
                      disabled={ii === 0}
                      onClick={() =>
                        update(ci, { items: moved(c.items, ii, -1) })
                      }
                    >
                      <Icon icon={ArrowUp} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Move "${item.text}" down`}
                      disabled={ii === c.items.length - 1}
                      onClick={() =>
                        update(ci, { items: moved(c.items, ii, 1) })
                      }
                    >
                      <Icon icon={ArrowDown} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove "${item.text}"`}
                      onClick={() =>
                        update(ci, {
                          items: c.items.filter((_, j) => j !== ii),
                        })
                      }
                    >
                      <Icon icon={X} />
                    </Button>
                  </li>
                ))}
              </ol>
              <form
                className="flex gap-2 pl-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  addItem(ci);
                }}
              >
                <label htmlFor={`new-item-${c.key}`} className="sr-only">
                  New sub-task in {c.name}
                </label>
                <input
                  id={`new-item-${c.key}`}
                  className={cn(inputClasses, "h-9 text-sm")}
                  maxLength={TODO_LIMITS.text}
                  placeholder="Add a sub-task"
                  value={c.newText}
                  onChange={(e) => update(ci, { newText: e.target.value })}
                />
                <Button
                  type="submit"
                  variant="ghost"
                  disabled={c.newText.trim() === ""}
                >
                  <Icon icon={Plus} />
                  Add
                </Button>
              </form>
            </li>
          ))}
        </ol>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            addCategory();
          }}
        >
          <label htmlFor="new-category" className="sr-only">
            New category
          </label>
          <input
            id="new-category"
            className={cn(inputClasses, "h-11")}
            maxLength={TODO_LIMITS.categoryName}
            placeholder="New category, e.g. Security"
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={newCategory.trim() === ""}
          >
            <Icon icon={Plus} />
            Add category
          </Button>
        </form>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <p className="text-xs text-foreground-secondary">
          Renaming or moving a sub-task keeps today&apos;s answer. Removing a
          sub-task (or its category) keeps its past answers in the records.
        </p>
      </div>
    </Sheet>
  );
}
