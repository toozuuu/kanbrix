import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { UserRound } from "lucide-react";
import { api } from "../../lib/api";
import { useWorkspace } from "../../context/WorkspaceContext";
import { Avatar } from "../ui/Avatar";
import { useDropdownDisclosure } from "../ui/useDropdownDisclosure";
import { cn } from "../../lib/utils";

const MAX_VISIBLE_AVATARS = 5;

interface MemberAvatarFilterProps {
  selectedIds: string[];
  includeUnassigned: boolean;
  onToggleMember: (userId: string) => void;
  onToggleUnassigned: () => void;
}

export function MemberAvatarFilter({
  selectedIds,
  includeUnassigned,
  onToggleMember,
  onToggleUnassigned,
}: MemberAvatarFilterProps) {
  const { currentWorkspace } = useWorkspace();
  const [open, setOpen] = useState(false);
  const disclosure = useDropdownDisclosure(open, setOpen);

  const membersQuery = useQuery({
    queryKey: ["workspace-members", currentWorkspace?.id],
    queryFn: () => api.workspaces.members(currentWorkspace!.id),
    enabled: !!currentWorkspace?.id,
  });

  const members = membersQuery.data ?? [];
  const visibleMembers = members.slice(0, MAX_VISIBLE_AVATARS);
  const overflowMembers = members.slice(MAX_VISIBLE_AVATARS);
  const overflowSelectedCount = overflowMembers.filter((m) => selectedIds.includes(m.user_id)).length;

  return (
    <div className="flex items-center" role="group" aria-label="Filter by board member">
      <div className="flex items-center -space-x-1.5">
        <button
          type="button"
          aria-label="Filter by Unassigned"
          aria-pressed={includeUnassigned}
          title="Unassigned"
          onClick={onToggleUnassigned}
          className={cn(
            "relative grid h-8 w-8 shrink-0 place-items-center rounded-full border bg-secondary text-muted-foreground ring-2 ring-card transition-transform hover:z-10 hover:scale-105 hover:text-foreground focus-visible:z-20 focus-visible:outline-none focus-visible:ring-primary",
            includeUnassigned
              ? "z-10 border-primary bg-primary/15 text-primary ring-primary"
              : "border-border",
          )}
        >
          <UserRound className="h-4 w-4" aria-hidden="true" />
        </button>

        {visibleMembers.map((member) => {
          const selected = selectedIds.includes(member.user_id);
          return (
            <button
              key={member.user_id}
              type="button"
              aria-label={`Filter by ${member.name}`}
              aria-pressed={selected}
              title={member.name}
              onClick={() => onToggleMember(member.user_id)}
              className={cn(
                "relative rounded-full ring-2 ring-card transition-transform hover:z-10 hover:scale-105 focus-visible:z-20 focus-visible:outline-none focus-visible:ring-primary",
                selected && "z-10 ring-primary",
              )}
            >
              <Avatar name={member.name} src={member.avatar_url} size="sm" className="h-8 w-8" />
            </button>
          );
        })}

        {overflowMembers.length > 0 && (
          <div className="relative" {...disclosure.container}>
            <button
              type="button"
              {...disclosure.trigger}
              aria-label={`Show ${overflowMembers.length} more members`}
              title="More members"
              onClick={() => setOpen((prev) => !prev)}
              className={cn(
                "relative grid h-8 w-8 shrink-0 place-items-center rounded-full border bg-secondary text-xs font-semibold text-foreground ring-2 ring-card transition-colors hover:z-10 hover:bg-accent focus-visible:z-20 focus-visible:outline-none focus-visible:ring-primary",
                overflowSelectedCount > 0 || open
                  ? "z-10 border-primary ring-primary"
                  : "border-border",
              )}
            >
              +{overflowMembers.length}
            </button>

            {open && (
              <div
                id={disclosure.panel.id}
                role="region"
                aria-label="More board members"
                className="absolute left-0 top-full z-40 mt-2 w-64 max-h-72 overflow-y-auto rounded-xl border border-border bg-card p-1.5 shadow-xl"
              >
                {overflowMembers.map((member) => {
                  const selected = selectedIds.includes(member.user_id);
                  return (
                    <label
                      key={member.user_id}
                      className={cn(
                        "flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors hover:bg-accent",
                        selected && "bg-primary/10 font-medium text-foreground",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => onToggleMember(member.user_id)}
                        className="h-4 w-4 rounded border-input"
                      />
                      <Avatar name={member.name} src={member.avatar_url} size="sm" className="h-6 w-6" />
                      <span className="min-w-0 flex-1 truncate">{member.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
