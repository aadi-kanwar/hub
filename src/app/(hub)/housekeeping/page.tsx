"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMe } from "@/components/app/session";
import { HousekeepingBoard } from "@/components/daily/housekeeping-board";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeader } from "@/components/ui/page-header";
import { LoadingState } from "@/components/ui/skeleton";
import { EmptyState, NotAuthorizedState } from "@/components/ui/states";
import { useQuery } from "@/lib/convex";

const REMEMBER = "hub-housekeeping-property";

/** Housekeeping, per property and day. Admins and wardens/managers. */
export default function HousekeepingPage() {
  const me = useMe();
  if (me === undefined || me === null) return <LoadingState />;
  if (me.profileType !== "admin" && me.profileType !== "warden") {
    return (
      <NotAuthorizedState description="Housekeeping is for admins and wardens." />
    );
  }
  return <Housekeeping />;
}

function Housekeeping() {
  // The same list of properties as the bed board: the ones this person manages.
  const places = useQuery(api.bedBoard.places, {});
  const [chosen, setChosen] = useState<Id<"properties"> | null>(() => {
    try {
      return typeof window === "undefined"
        ? null
        : (localStorage.getItem(REMEMBER) as Id<"properties"> | null);
    } catch {
      return null;
    }
  });
  if (places === undefined) return <LoadingState />;
  const properties = places.properties;
  if (properties.length === 0) {
    return (
      <>
        <PageHeader title="Housekeeping" />
        <EmptyState
          icon={Sparkles}
          title="No properties yet"
          description={
            places.canEdit
              ? "Add a property on the Properties page first."
              : "You aren't assigned to a property yet. Ask your PG's admin."
          }
        />
      </>
    );
  }
  const current =
    properties.find((p) => p.propertyId === chosen) ?? properties[0];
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
      <PageHeader
        title="Housekeeping"
        description="Choose what’s being done today (sweep, mop, washroom, dusting, deep cleaning), then tick it off room by room."
        actions={
          properties.length > 1 ? (
            <div className="w-full sm:w-64">
              <label htmlFor="hk-property" className="sr-only">
                Property
              </label>
              <NativeSelect
                id="hk-property"
                value={current.propertyId}
                onChange={(e) => choose(e.target.value as Id<"properties">)}
              >
                {properties.map((p) => (
                  <option key={p.propertyId} value={p.propertyId}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          ) : null
        }
      />
      <HousekeepingBoard
        key={current.propertyId}
        propertyId={current.propertyId}
        isAdmin={places.canEdit}
      />
    </>
  );
}
