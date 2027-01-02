import { ProjectSpinner } from "../ui/ProjectSpinner";
import { useDropdownDisclosure } from "../ui/useDropdownDisclosure";
import { useConfiguration } from "../../context/useConfiguration";
import { Link, useMatch } from "react-router-dom";
import { useState } from "react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useMotionAllowed } from "../../lib/useMotionAllowed";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, Plus, Bell, Check, HelpCircle, Keyboard, Bot, X } from "lucide-react";
import { Button } from "../ui/Button";
import { Avatar } from "../ui/Avatar";
import { useWorkspace } from "../../context/WorkspaceContext";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../ui/Toast";
import { api } from "../../lib/api";
import type { Notification } from "../../types";
import { formatRelativeTime } from "../../lib/utils";
import { projectDocPath } from "../../lib/docLinks";
import { isUuid, issuePath } from "../../lib/issueLinks";
import { useLiveRefresh } from "../../lib/useWebSocket";

function mentionDestination(notification: Notification) {
  const { issue_id, comment_id, doc_id, project_id, title } = notification.payload ?? {};
  const name = typeof title === "string" && title.trim() ? title : null;
  const actor = notification.actor_name ?? "Someone";
  switch (notification.type) {
    case "issue.mention":
      return isUuid(issue_id) ? {
        to: issuePath(issue_id),
        label: `${actor} mentioned you in ${name ?? "a ticket"}`,
      } : null;
    case "comment.mention":
      return isUuid(issue_id) ? {
        to: issuePath(issue_id, isUuid(comment_id) ? comment_id : undefined),
        label: `${actor} mentioned you in a comment on ${name ?? "a ticket"}`,
      } : null;
    case "doc.mention":
      return isUuid(project_id) && isUuid(doc_id) ? {
        to: projectDocPath(project_id, doc_id),
        label: `${actor} mentioned you in ${name ?? "a doc"}`,
      } : null;
    default:
      return null;
  }
}

interface HeaderProps {
  sidebarCollapsed: boolean;
  onOpenCreateIssue: () => void;
  onOpenCommandPalette: () => void;
  onOpenKeyboardShortcuts: () => void;
  onOpenMcpConnect: () => void;
}

export function Header({
  sidebarCollapsed,
  onOpenCreateIssue,
  onOpenCommandPalette,
  onOpenKeyboardShortcuts,
  onOpenMcpConnect,
}: HeaderProps) {
  const cfg = useConfiguration().data?.configuration;
  const { currentProject, currentWorkspace, refreshWorkspaces } = useWorkspace();
  const { user } = useAuth();
  const client = useQueryClient();
  const animated = useMotionAllowed();
  const { toast } = useToast();
  const isBoard = useMatch("/kanban") !== null;
  const role = currentWorkspace?.role;
  const showCreateIssue =
    !isBoard
    && !!currentProject
    && !!role
    && role !== "Viewer"
    && (role === "Owner" || !cfg?.restrictions?.[role]?.includes("edit_issues"));
  const notificationKey = ["notifications", user?.id];
  const notificationQuery = useQuery({
    queryKey: notificationKey,
    queryFn: api.notifications.list,
    enabled: !!user,
  });
  useLiveRefresh("/api/v1/notifications/live", user?.id, () => {
    void client.invalidateQueries({ queryKey: notificationKey });
  });
  const notifications = notificationQuery.data ?? [];
  const [showNotifications, setShowNotifications] = useState(false);
  const disclosure = useDropdownDisclosure(showNotifications, setShowNotifications);
  const [inviteActionId, setInviteActionId] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const helpDisclosure = useDropdownDisclosure(showHelp, setShowHelp);

  const handleToggleNotifications = () => {
    if (!showNotifications && !notificationQuery.isFetching) {
      void notificationQuery.refetch();
    }
    setShowNotifications(!showNotifications);
  };

  const recordRead = (id: string) => {
    client.setQueryData<Notification[]>(notificationKey, previous => previous?.map(item =>
      item.id === id ? { ...item, read_at: item.read_at ?? new Date().toISOString() } : item,
    ));
    void client.invalidateQueries({ queryKey: notificationKey });
  };

  const handleMarkRead = async (id: string) => {
    try {
      await api.notifications.markRead(id);
      recordRead(id);
    } catch (e) {
      console.error(e);
    }
  };

  const invitationIdOf = (n: Notification) =>
    n.type === "workspace.invitation" && typeof n.payload?.invitation_id === "string"
      ? n.payload.invitation_id
      : null;

  const handleAcceptInvitation = async (n: Notification) => {
    const invitationId = invitationIdOf(n);
    if (!invitationId) return;
    try {
      setInviteActionId(n.id);
      await api.workspaces.acceptInvitation(invitationId);
      recordRead(n.id);
      await refreshWorkspaces();
      toast("Joined workspace", "success");
    } catch (err: any) {
      toast(err?.message || "Could not accept invitation", "error");
    } finally {
      setInviteActionId(null);
    }
  };

  const handleDeclineInvitation = async (n: Notification) => {
    const invitationId = invitationIdOf(n);
    if (!invitationId) return;
    try {
      setInviteActionId(n.id);
      await api.workspaces.declineInvitation(invitationId);
      recordRead(n.id);
      toast("Invitation declined", "success");
    } catch (err: any) {
      toast(err?.message || "Could not decline invitation", "error");
    } finally {
      setInviteActionId(null);
    }
  };

  const unreadCount = notifications.filter(n => !n.read_at).length;

  return (
    <header className="glass-bar relative z-40 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/80 pr-4 sm:gap-4 sm:pr-6 lg:pr-8 md:gap-0">
      <Link
        to="/dashboard"
        aria-label={cfg?.brand || "Kanbrix"}
        className="motion-rail flex h-9 min-w-0 shrink-0 items-center gap-2 pl-2 sm:pl-4 md:w-[var(--sidebar-width)] md:border-r md:border-border md:pr-2"
      >
        <img
          referrerPolicy="no-referrer"
          src={cfg?.logo || "/kanbrix.svg"}
          alt=""
          width="32"
          height="32"
          className="h-8 w-8 shrink-0 object-contain"
        />
        <span
          translate="no"
          className={`notranslate truncate font-serif text-xl tracking-tight ${sidebarCollapsed ? "md:hidden" : ""}`}
        >
          {cfg?.brand || "Kanbrix"}
        </span>
      </Link>
      <div className="hidden min-w-0 flex-1 items-center gap-3 px-4 md:flex">
        {currentWorkspace?.avatar_url ? (
          <Avatar
            name={currentWorkspace.name}
            src={currentWorkspace.avatar_url}
            size="sm"
            className="rounded-md"
          />
        ) : null}
        <div className="min-w-0">
          <p className="truncate text-xs text-muted-foreground">{currentWorkspace?.name}</p>
          <p className="truncate text-sm font-semibold">{currentProject?.name || "All Projects"}</p>
        </div>
        {currentProject && (
          <span
            translate="no"
            className="notranslate hidden max-w-24 truncate rounded border border-border px-1.5 font-mono text-xs text-muted-foreground xl:inline"
          >
            {currentProject.project_key}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <button
          type="button"
          aria-label="Search issues"
          onClick={onOpenCommandPalette}
          className="flex h-11 min-w-11 items-center justify-center gap-4 rounded-md text-sm text-muted-foreground hover:bg-accent sm:h-[var(--control-height)] sm:justify-between sm:border sm:border-border sm:bg-background sm:px-3 lg:w-52"
        >
          <div className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Search issues…</span>
          </div>
          <kbd className="hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground sm:inline">
            /
          </kbd>
        </button>

        <div className="relative" {...disclosure.container}>
          <button
            type="button"
            {...disclosure.trigger}
            onClick={handleToggleNotifications}
            className="relative grid size-11 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:size-[var(--control-height)]"
            aria-label="Notifications"
            title="Notifications"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            {unreadCount > 0 && (
              <m.span
                aria-hidden="true"
                initial={animated ? { opacity: 0, scale: 0.75 } : false}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: animated ? 0.16 : 0, ease: "easeOut" }}
                className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary"
              />
            )}
          </button>

          {showNotifications && (
            <>
              <div aria-hidden="true" className="fixed inset-0 z-40" onClick={() => setShowNotifications(false)} />
              <div
                {...disclosure.panel}
                className="dropdown-surface fixed inset-x-3 top-14 z-50 sm:absolute sm:inset-auto sm:right-0 sm:mt-2 sm:w-80"
              >
                <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
                  <span className="text-xs font-semibold text-foreground">Notifications</span>
                  {unreadCount > 0 && (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                      {unreadCount} unread
                    </span>
                  )}
                </div>

                <div className="mt-1 max-h-72 divide-y divide-border/40 overflow-y-auto">
                  {notificationQuery.isPending ? (
                    <ProjectSpinner size="sm" message="Loading notifications." className="p-3" />
                  ) : notificationQuery.isError && !notificationQuery.data ? (
                    <p role="alert" className="p-3 text-sm">
                      Could not load notifications.{" "}
                      <button type="button" className="underline" onClick={() => void notificationQuery.refetch()}>
                        Retry
                      </button>
                    </p>
                  ) : notifications.length === 0 ? (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                      No notifications yet
                    </div>
                  ) : null}
                  {notificationQuery.data && (
                    <AnimatePresence initial={false}>
                      {notifications.map(n => {
                        const invitationId = invitationIdOf(n);
                        const invitePending = Boolean(invitationId) && !n.read_at;
                        const destination = mentionDestination(n);
                        return (
                          <m.div
                            key={n.id}
                            initial={animated ? { opacity: 0, y: -4 } : false}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: animated ? 0.18 : 0, ease: "easeOut" }}
                            className={`p-2.5 text-xs transition-colors hover:bg-accent/50 ${
                              !n.read_at ? "bg-primary/5" : ""
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              {destination ? (
                                <Link
                                  to={destination.to}
                                  onClick={() => {
                                    setShowNotifications(false);
                                    if (!n.read_at) void handleMarkRead(n.id);
                                  }}
                                  className="min-w-0 flex-1 rounded-sm font-medium text-foreground/90 hover:underline"
                                >
                                  {destination.label}
                                  <span className="mt-1 block font-normal text-muted-foreground">
                                    {formatRelativeTime(n.created_at)}
                                  </span>
                                </Link>
                              ) : (
                                <p className="font-medium text-foreground/90">{n.payload?.message || n.type}</p>
                              )}
                              {!n.read_at && !invitePending && (
                                <button
                                  type="button"
                                  onClick={() => void handleMarkRead(n.id)}
                                  className="p-0.5 text-primary hover:text-primary-hover"
                                  aria-label="Mark read"
                                  title="Mark read"
                                >
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                            {!destination && <span className="mt-1 block text-xs text-muted-foreground">
                              {formatRelativeTime(n.created_at)}
                            </span>}
                            {invitePending ? (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  disabled={inviteActionId === n.id}
                                  isLoading={inviteActionId === n.id}
                                  onClick={() => void handleAcceptInvitation(n)}
                                >
                                  Accept
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs"
                                  disabled={inviteActionId === n.id}
                                  onClick={() => void handleDeclineInvitation(n)}
                                >
                                  <X className="mr-1 h-3 w-3" aria-hidden="true" />
                                  Decline
                                </Button>
                              </div>
                            ) : null}
                          </m.div>
                      );
                      })}
                    </AnimatePresence>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {showCreateIssue && (
          <Button
            type="button"
            size="sm"
            aria-label="New Issue"
            onClick={onOpenCreateIssue}
            className="size-11 gap-1.5 p-0 sm:h-[var(--control-height)] sm:w-auto sm:px-3"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">New Issue</span>
          </Button>
        )}

        <div className="relative" {...helpDisclosure.container}>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            {...helpDisclosure.trigger}
            onClick={() => setShowHelp(open => !open)}
            className="size-11 p-0 sm:size-[var(--control-height)]"
            aria-label="Help"
            title="Help"
          >
            <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>

          {showHelp && (
            <>
              <div aria-hidden="true" className="fixed inset-0 z-40" onClick={() => setShowHelp(false)} />
              <div
                {...helpDisclosure.panel}
                className="dropdown-surface absolute right-0 z-50 mt-2 w-56 overflow-hidden p-1"
              >
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-accent"
                  onClick={() => {
                    setShowHelp(false);
                    onOpenKeyboardShortcuts();
                  }}
                >
                  <Keyboard className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  Keyboard shortcuts
                </button>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-accent"
                  onClick={() => {
                    setShowHelp(false);
                    onOpenMcpConnect();
                  }}
                >
                  <Bot className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  Connect with MCP
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
