"use client";

import { api } from "@convex/_generated/api";
import { useMe } from "@/components/app/session";
import { ToolTile } from "@/components/app/tool-tile";
import { TodoSection } from "@/components/daily/todo-section";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { PageHeader } from "@/components/ui/page-header";
import { LoadingState } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { useQuery } from "@/lib/convex";

/**
 * The dashboard: the person's tools (small tiles, one row on a laptop,
 * two per row on a phone), and for admins and wardens/managers, today's
 * to-dos for their properties. Both sections can be collapsed.
 */
export default function ToolsPage() {
  const me = useMe();
  const tools = useQuery(api.tools.mine, {});
  const managesProperties =
    me?.profileType === "admin" || me?.profileType === "warden";
  return (
    <>
      <PageHeader
        title={me ? `Hi, ${me.name.split(" ")[0]}` : "Tools"}
        description={
          me && me.propertyNames.length > 0
            ? `${me.propertyNames.join(", ")}. Open a tool and you’re signed in to it. No second login.`
            : "Open a tool and you’re signed in to it. No second login."
        }
      />
      <CollapsibleSection
        title="Tools"
        storageKey="tools"
        summary={
          tools && tools.length > 0
            ? `${tools.length} ${tools.length === 1 ? "tool" : "tools"}`
            : undefined
        }
      >
        {tools === undefined ? (
          <LoadingState rows={1} />
        ) : tools.length === 0 ? (
          <EmptyState
            title="No tools yet"
            description="Your profile doesn’t have any tools yet. Ask your PG’s admin."
          />
        ) : (
          <ul className="grid grid-cols-2 gap-3 lg:auto-cols-fr lg:grid-flow-col">
            {tools.map((tool) => (
              <li key={tool.id}>
                <ToolTile tool={tool} />
              </li>
            ))}
          </ul>
        )}
      </CollapsibleSection>
      {managesProperties ? <TodoSection /> : null}
    </>
  );
}
