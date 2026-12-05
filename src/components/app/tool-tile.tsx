"use client";

import { useAction } from "convex/react";
import { ArrowRight } from "lucide-react";
import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { Icon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { friendlyError } from "@/lib/errors";

export type Tool = FunctionReturnType<typeof api.tools.mine>[number];

/** A small tool tile: the whole tile opens the tool, already signed in. */
export function ToolTile({ tool }: { tool: Tool }) {
  const getTicket = useAction(api.launch.ticket);
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      aria-busy={busy || undefined}
      aria-label={`Open ${tool.name}`}
      onClick={async () => {
        setBusy(true);
        try {
          const { url } = await getTicket({ toolId: tool.id });
          // Same tab: the ticket is only valid for 60 seconds and is used at once.
          window.location.assign(url);
        } catch (error) {
          toast.error(friendlyError(error));
          setBusy(false);
        }
      }}
      className="group flex h-full w-full flex-col gap-2 rounded-md border border-border bg-surface p-3 text-left shadow-sm transition-colors hover:border-border-strong hover:bg-subtle disabled:opacity-70 sm:p-4"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex size-9 items-center justify-center rounded-full bg-primary-subtle text-primary-text">
          <DynamicIcon
            name={tool.icon as IconName}
            className="size-4.5"
            aria-hidden
          />
        </span>
        {busy ? (
          <Spinner />
        ) : (
          <Icon
            icon={ArrowRight}
            className="text-foreground-secondary transition-transform group-hover:translate-x-0.5"
          />
        )}
      </span>
      <span className="font-serif text-lg leading-tight tracking-tight">
        {tool.name}
      </span>
      <span className="line-clamp-2 text-xs text-foreground-secondary">
        {tool.description}
      </span>
    </button>
  );
}
