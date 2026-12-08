import { ProjectSpinner } from "../components/ui/ProjectSpinner";
import { SelectBox } from "../components/ui/SelectBox";
import type React from "react";
import { useState } from "react";
import { useWorkspace } from "../context/WorkspaceContext";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../components/ui/Button";
import { Modal } from "../components/ui/Modal";
import { ConfirmModal } from "../components/ui/ConfirmModal";
import { Input } from "../components/ui/Input";
import { Avatar } from "../components/ui/Avatar";
import { useToast } from "../components/ui/Toast";
import { copyTextToClipboard, formatDate } from "../lib/utils";
import { UserPlus, Shield, UserMinus, Crown } from "lucide-react";
import type { WorkspaceMember } from "../types";
import { WorkspaceTeamsPanel } from "../components/WorkspaceTeamsPanel";
import { ScimTokensPanel } from "../components/ScimTokensPanel";

type EditableRole = Exclude<WorkspaceMember["role"], "Owner">;
const roleOptions: Record<EditableRole, string> = {
  Admin: "Admin (can manage settings and invite members)",
  Member: "Member (can create and edit issues)",
  Viewer: "Viewer (read-only access)",
};

export function MembersPage() {
  const { currentWorkspace, refreshWorkspaces } = useWorkspace();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const workspaceId = currentWorkspace?.id;
  const memberKey = ["workspace-members", workspaceId];
  const memberQuery = useQuery({
    queryKey: memberKey,
    enabled: Boolean(workspaceId),
    queryFn: () => api.workspaces.members(workspaceId!),
    refetchOnWindowFocus: "always",
  });
  const members = memberQuery.data ?? [];
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("Member");
  const [isLoading, setIsLoading] = useState(false);
  const [invitation, setInvitation] = useState<{
    link: string;
    sent: boolean;
    notified: boolean;
  }>();
  const [removingMember, setRemovingMember] = useState<WorkspaceMember | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  const [transferMember, setTransferMember] = useState<WorkspaceMember | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);
  const [roleEdit, setRoleEdit] = useState<{
    workspaceId: string;
    member: WorkspaceMember;
    role: EditableRole;
  } | null>(null);
  const [roleBusy, setRoleBusy] = useState(false);
  const { toast } = useToast();

  const closeInvite = () => {
    setIsModalOpen(false);
    setInvitation(undefined);
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentWorkspace || !email.trim()) return;

    try {
      setIsLoading(true);
      const result = await api.workspaces.invite(currentWorkspace.id, { email: email.trim(), role });
      setEmail("");
      setInvitation({
        link: result.invitation_link,
        sent: result.email_sent,
        notified: result.notified_existing_user,
      });
      toast(
        result.notified_existing_user ? "Invitation sent to Notifications." : result.email_sent ? "Invitation emailed." : "Invitation created.",
        "success",
      );
    } catch (err: any) {
      toast(err.message || "Failed to invite member", "error");
    } finally {
      setIsLoading(false);
    }
  };

  const handleRemoveMember = async () => {
    if (!currentWorkspace || !removingMember) return;
    try {
      setRemovingBusy(true);
      await api.workspaces.removeMember(currentWorkspace.id, removingMember.user_id);
      toast(`${removingMember.name} removed from the workspace`, "success");
      setRemovingMember(null);
      await queryClient.invalidateQueries({ queryKey: memberKey });
    } catch (err: any) {
      toast(err.message || "Failed to remove member", "error");
    } finally {
      setRemovingBusy(false);
    }
  };

  const handleTransferOwnership = async () => {
    if (!currentWorkspace || !transferMember) return;
    try {
      setTransferBusy(true);
      await api.workspaces.transferOwnership(currentWorkspace.id, transferMember.user_id);
      toast(`Ownership transferred to ${transferMember.name}. You are now an Admin.`, "success");
      setTransferMember(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: memberKey }),
        refreshWorkspaces(),
      ]);
    } catch (err: any) {
      toast(err.message || "Failed to transfer ownership", "error");
    } finally {
      setTransferBusy(false);
    }
  };

  const canManage = currentWorkspace?.role === "Owner" || currentWorkspace?.role === "Admin";
  const isOwner = currentWorkspace?.role === "Owner";
  const activeRoleEdit = isOwner && roleEdit?.workspaceId === workspaceId ? roleEdit : null;

  const handleSaveRole = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeRoleEdit || roleBusy || activeRoleEdit.role === activeRoleEdit.member.role) return;
    const { workspaceId: editedWorkspace, member, role: newRole } = activeRoleEdit;
    const editedKey = ["workspace-members", editedWorkspace];
    setRoleBusy(true);
    try {
      await api.workspaces.updateMemberRole(editedWorkspace, member.user_id, newRole);
      queryClient.setQueryData<WorkspaceMember[]>(editedKey, previous => previous?.map(row =>
        row.user_id === member.user_id ? { ...row, role: newRole } : row,
      ));
      setRoleEdit(previous => previous === activeRoleEdit ? null : previous);
      void queryClient.invalidateQueries({ queryKey: editedKey });
      toast(`Updated ${member.name}'s role to ${newRole}.`, "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update the member role.", "error");
    } finally {
      setRoleBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-[112rem] space-y-6">
      <div className="page-header">
        <div>
          <h1 className="page-heading">Team Members</h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Manage who has access to the <span className="font-semibold text-foreground">{currentWorkspace?.name}</span> workspace.
          </p>
        </div>

        {canManage && (
          <Button size="sm" onClick={() => setIsModalOpen(true)} className="gap-1.5">
            <UserPlus className="h-3.5 w-3.5" />
            <span>Invite Member</span>
          </Button>
        )}
      </div>

      {workspaceId && memberQuery.isPending && <ProjectSpinner size="sm" message="Loading members."/>}
      {memberQuery.isError && <p role="alert">Could not load members. <button type="button" className="underline" onClick={() => void memberQuery.refetch()}>Retry</button></p>}
      <section aria-label="Workspace members" className="max-w-full overflow-x-auto rounded-2xl border border-border bg-card shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="bg-muted/50 border-b border-border text-xs uppercase tracking-wider font-semibold text-muted-foreground">
            <tr>
              <th className="py-3 px-4">User</th>
              <th className="py-3 px-4">Email</th>
              <th className="py-3 px-4">Role</th>
              <th className="py-3 px-4">Joined</th>
              {isOwner ? <th className="py-3 px-4 text-right">Actions</th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {members.map((m) => {
              const canEditMember =
                isOwner
                && m.role !== "Owner"
                && m.user_id !== user?.id
                && m.user_id !== currentWorkspace?.owner_id;
              return (
                <tr key={m.user_id} className="hover:bg-accent/30 transition-colors">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={m.name} src={m.avatar_url} size="sm" />
                      <span className="font-semibold text-foreground">{m.name}</span>
                    </div>
                  </td>
                  <td className="py-3 px-4 text-muted-foreground">{m.email}</td>
                  <td className="py-3 px-4">
                    <span className="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full border border-border bg-secondary text-xs">
                      <Shield className="h-3 w-3 text-primary" />
                      {m.role}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-muted-foreground">{formatDate(m.joined_at)}</td>
                  {isOwner ? (
                    <td className="py-3 px-4 text-right">
                      {canEditMember ? (
                        <div className="flex flex-wrap justify-end gap-1">
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            aria-label={`Change role for ${m.name}`}
                            onClick={() => {
                              if (workspaceId && m.role !== "Owner") {
                                setRoleEdit({ workspaceId, member: m, role: m.role });
                              }
                            }}
                          >
                            Change role
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="gap-1"
                            aria-label={`Transfer ownership to ${m.name}`}
                            onClick={() => setTransferMember(m)}
                          >
                            <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                            Transfer ownership
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            aria-label={`Remove ${m.name}`}
                            onClick={() => setRemovingMember(m)}
                          >
                            <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                            Remove
                          </Button>
                        </div>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {workspaceId && (
        <WorkspaceTeamsPanel
          workspaceId={workspaceId}
          workspaceMembers={members}
          canManage={currentWorkspace?.role === "Owner" || currentWorkspace?.role === "Admin"}
        />
      )}

      {workspaceId && (currentWorkspace?.role === "Owner" || currentWorkspace?.role === "Admin") && (
        <ScimTokensPanel workspaceId={workspaceId} />
      )}

      <Modal
        isOpen={isModalOpen}
        onClose={() => { if (!isLoading) closeInvite(); }}
        title="Invite Member to Workspace"
        description="Existing accounts receive an invitation in Notifications. New users open their link first."
      >
        {invitation ? (
          <div className="space-y-4">
            <p role="status" className="text-sm">
              {invitation.notified
                ? "The invitee can accept in Notifications. This invitation expires in 7 days."
                : invitation.sent
                ? "Invitation emailed. The link expires in 7 days."
                : "Share this link privately with the invitee. It expires in 7 days."}
            </p>
            <Input label="Invitation link" value={invitation.link} readOnly onFocus={event => event.currentTarget.select()} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={closeInvite}>Done</Button>
                <Button type="button" onClick={async () => {
                  if (await copyTextToClipboard(invitation.link)) {
                    toast("Invitation link copied.", "success");
                  } else {
                    toast("Select the invitation link and copy it manually.", "error");
                  }
                }}>Copy link</Button>
            </div>
          </div>
        ) : <form onSubmit={handleInvite} className="space-y-4">
          <Input
            type="email"
            label="User Email"
            placeholder="colleague@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <div className="space-y-1.5">
            <label htmlFor="workspace-role" className="block text-xs font-semibold text-foreground/80 tracking-wide">
              Workspace Role
            </label>
            <SelectBox fullWidth id="workspace-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              {Object.entries(roleOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </SelectBox>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="outline" onClick={closeInvite} disabled={isLoading}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isLoading}>
              Send Invitation
            </Button>
          </div>
        </form>}
      </Modal>

      <Modal
        isOpen={Boolean(activeRoleEdit)}
        onClose={() => { if (!roleBusy) setRoleEdit(null); }}
        title="Change member role"
        description={activeRoleEdit ? `Update workspace access for ${activeRoleEdit.member.name}.` : undefined}
        maxWidth="sm"
      >
        {activeRoleEdit && <form onSubmit={handleSaveRole} className="space-y-4">
          <label className="block space-y-1.5 text-xs font-semibold">
            <span>Workspace role</span>
            <SelectBox
              fullWidth
              value={activeRoleEdit.role}
              disabled={roleBusy}
              onChange={event => setRoleEdit({ ...activeRoleEdit, role: event.target.value as EditableRole })}
            >
              {Object.entries(roleOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </SelectBox>
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={roleBusy} onClick={() => setRoleEdit(null)}>Cancel</Button>
            <Button
              type="submit"
              isLoading={roleBusy}
              disabled={activeRoleEdit.role === activeRoleEdit.member.role}
            >
              Save role
            </Button>
          </div>
        </form>}
      </Modal>

      <ConfirmModal
        isOpen={Boolean(removingMember)}
        onClose={() => {
          if (!removingBusy) setRemovingMember(null);
        }}
        onConfirm={() => void handleRemoveMember()}
        title="Remove team member"
        description={
          removingMember
            ? `Remove ${removingMember.name} (${removingMember.email}) from this workspace? They will lose access immediately.`
            : undefined
        }
        confirmText="Remove member"
        variant="destructive"
        isLoading={removingBusy}
      />

      <ConfirmModal
        isOpen={Boolean(transferMember)}
        onClose={() => {
          if (!transferBusy) setTransferMember(null);
        }}
        onConfirm={() => void handleTransferOwnership()}
        title="Transfer workspace ownership"
        description={
          transferMember
            ? `Make ${transferMember.name} (${transferMember.email}) the owner of this workspace? You will become an Admin and can no longer transfer ownership until they transfer it back.`
            : undefined
        }
        confirmText="Transfer ownership"
        variant="destructive"
        isLoading={transferBusy}
      />
    </div>
  );
}
