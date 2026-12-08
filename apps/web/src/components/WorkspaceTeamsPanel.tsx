import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, UserMinus, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { teamsApi, type WorkspaceTeam } from "../lib/api/forgeDevHub";
import type { WorkspaceMember } from "../types";
import { Avatar } from "./ui/Avatar";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { SelectBox } from "./ui/SelectBox";
import { useToast } from "./ui/Toast";

function TeamMembersEditor({
  workspaceId,
  team,
  workspaceMembers,
  canManage,
}: {
  workspaceId: string;
  team: WorkspaceTeam;
  workspaceMembers: WorkspaceMember[];
  canManage: boolean;
}) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [selectedUserId, setSelectedUserId] = useState("");
  const [busy, setBusy] = useState(false);

  const membersQuery = useQuery({
    queryKey: ["workspace-team-members", workspaceId, team.id],
    queryFn: () => teamsApi.listMembers(workspaceId, team.id),
  });

  const teamMembers = membersQuery.data ?? [];
  const memberIds = new Set(teamMembers.map((m) => m.user_id));
  const available = workspaceMembers.filter((m) => !memberIds.has(m.user_id));

  async function handleAdd() {
    if (!selectedUserId || busy) return;
    setBusy(true);
    try {
      await teamsApi.addMember(workspaceId, team.id, selectedUserId);
      setSelectedUserId("");
      await client.invalidateQueries({ queryKey: ["workspace-team-members", workspaceId, team.id] });
      await client.invalidateQueries({ queryKey: ["workspace-teams", workspaceId] });
      toast("Member added to team", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add member", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(userId: string) {
    setBusy(true);
    try {
      await teamsApi.removeMember(workspaceId, team.id, userId);
      await client.invalidateQueries({ queryKey: ["workspace-team-members", workspaceId, team.id] });
      await client.invalidateQueries({ queryKey: ["workspace-teams", workspaceId] });
      toast("Member removed from team", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not remove member", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-2.5 border-t border-border/60 pt-3">
      {canManage && available.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <SelectBox
            aria-label={`Add member to ${team.name}`}
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            className="min-w-[12rem]"
          >
            <option value="">Select workspace member…</option>
            {available.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.name} ({m.email})
              </option>
            ))}
          </SelectBox>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!selectedUserId || busy}
            onClick={() => void handleAdd()}
            className="gap-1"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Add
          </Button>
        </div>
      )}

      {teamMembers.length === 0 ? (
        <p className="text-xs text-muted-foreground">No members in this team yet.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {teamMembers.map((m) => (
            <li
              key={m.user_id}
              className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1 text-xs"
            >
              <Avatar name={m.name} src={m.avatar_url} size="xs" className="h-4 w-4 text-[8px]" />
              <span className="font-medium text-foreground">{m.name}</span>
              {canManage && (
                <button
                  type="button"
                  aria-label={`Remove ${m.name} from ${team.name}`}
                  disabled={busy}
                  onClick={() => void handleRemove(m.user_id)}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <UserMinus className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function WorkspaceTeamsPanel({
  workspaceId,
  workspaceMembers,
  canManage,
}: {
  workspaceId: string;
  workspaceMembers: WorkspaceMember[];
  canManage: boolean;
}) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [permission, setPermission] = useState<"read" | "write" | "admin">("write");
  const [expandedTeamId, setExpandedTeamId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const teamsQuery = useQuery({
    queryKey: ["workspace-teams", workspaceId],
    queryFn: () => teamsApi.list(workspaceId),
    enabled: Boolean(workspaceId),
  });

  const teams = teamsQuery.data ?? [];

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await teamsApi.create(workspaceId, {
        name: name.trim(),
        description: description.trim() || undefined,
        permission,
      });
      setName("");
      setDescription("");
      setPermission("write");
      setShowCreate(false);
      await client.invalidateQueries({ queryKey: ["workspace-teams", workspaceId] });
      toast("Team created", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create team", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(team: WorkspaceTeam) {
    setBusy(true);
    try {
      await teamsApi.delete(workspaceId, team.id);
      await client.invalidateQueries({ queryKey: ["workspace-teams", workspaceId] });
      toast(`Deleted team ${team.name}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete team", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-border/75 bg-card p-5 shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Users className="h-4 w-4 text-primary" aria-hidden="true" />
            Organization Teams
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Group workspace members into permissioned teams (read, write, or admin).
          </p>
        </div>
        {canManage && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setShowCreate((v) => !v)}
            className="gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New team
          </Button>
        )}
      </div>

      {showCreate && canManage && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="grid gap-3 rounded-xl border border-border bg-secondary/20 p-3 sm:grid-cols-3"
        >
          <Input
            label="Team name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Platform Engineering"
            required
          />
          <Input
            label="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Core backend & infra team"
          />
          <div className="space-y-1.5">
            <label htmlFor="team-permission" className="block text-xs font-semibold text-foreground/80">
              Default permission
            </label>
            <SelectBox
              id="team-permission"
              fullWidth
              value={permission}
              onChange={(e) => setPermission(e.target.value as "read" | "write" | "admin")}
            >
              <option value="read">Read (view &amp; comment)</option>
              <option value="write">Write (create &amp; edit)</option>
              <option value="admin">Admin (manage projects)</option>
            </SelectBox>
          </div>
          <div className="flex justify-end gap-2 sm:col-span-3">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={busy}>
              Create team
            </Button>
          </div>
        </form>
      )}

      {teams.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No teams configured yet. Create teams like Frontend, Backend, or Security to organize access.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {teams.map((team) => {
            const expanded = expandedTeamId === team.id;
            return (
              <li
                key={team.id}
                className="rounded-xl border border-border/70 bg-secondary/15 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{team.name}</span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        @{team.slug}
                      </span>
                      <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-medium capitalize text-muted-foreground">
                        {team.permission}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {team.member_count} {team.member_count === 1 ? "member" : "members"}
                      </span>
                    </div>
                    {team.description && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{team.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setExpandedTeamId(expanded ? null : team.id)}
                    >
                      {expanded ? "Hide members" : "Manage members"}
                    </Button>
                    {canManage && (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        aria-label={`Delete team ${team.name}`}
                        disabled={busy}
                        onClick={() => void handleDelete(team)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>
                {expanded && (
                  <TeamMembersEditor
                    workspaceId={workspaceId}
                    team={team}
                    workspaceMembers={workspaceMembers}
                    canManage={canManage}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
