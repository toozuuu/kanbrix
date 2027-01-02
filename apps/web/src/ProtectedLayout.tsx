import { useQuery, useQueryClient } from "@tanstack/react-query";
import {api, ApiError} from "./lib/api";
import { isUuid, issueIdFromLink, issuePath } from "./lib/issueLinks";
import { useWorkflow } from "./context/useWorkflow";
import { useConfiguration } from "./context/useConfiguration";
import { useState, useEffect, useMemo, useCallback, lazy, Suspense } from "react";
import { AnimatePresence } from "motion/react";
import { Routes, Route, Navigate, Link, useLocation, useMatch, useNavigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { ProjectScope, useWorkspace } from "./context/WorkspaceContext";
import { Sidebar } from "./components/layout/Sidebar";
import { Header } from "./components/layout/Header";
import { OfflineBanner } from "./components/layout/OfflineBanner";
import { ProjectSpinner } from "./components/ui/ProjectSpinner";
import type { Issue, Project } from "./types";

const DashboardPage = lazy(() => import("./pages/DashboardPage").then(m => ({ default: m.DashboardPage })));
const MyWorkPage = lazy(() => import("./pages/MyWorkPage").then(m => ({ default: m.MyWorkPage })));
const KanbanPage = lazy(() => import("./pages/KanbanPage").then(m => ({ default: m.KanbanPage })));
const BacklogPage = lazy(() => import("./pages/BacklogPage").then(m => ({ default: m.BacklogPage })));
const ProjectDocsPage = lazy(() => import("./pages/ProjectDocsPage").then(m => ({ default: m.ProjectDocsPage })));
const CodePage = lazy(() => import("./pages/CodePage").then(m => ({ default: m.CodePage })));
const PackagesPage = lazy(() => import("./pages/PackagesPage").then(m => ({ default: m.PackagesPage })));
const ServiceDeskPage = lazy(() => import("./pages/ServiceDeskPage").then(m => ({ default: m.ServiceDeskPage })));
const AssetsPage = lazy(() => import("./pages/AssetsPage").then(m => ({ default: m.AssetsPage })));
const ProjectsPage = lazy(() => import("./pages/ProjectsPage").then(m => ({ default: m.ProjectsPage })));
const PortfolioPage = lazy(() => import("./pages/PortfolioPage").then(m => ({ default: m.PortfolioPage })));
const MembersPage = lazy(() => import("./pages/MembersPage").then(m => ({ default: m.MembersPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then(m => ({ default: m.SettingsPage })));
const CommandPalette = lazy(() => import("./components/layout/CommandPalette").then(m => ({ default: m.CommandPalette })));
const KeyboardShortcuts = lazy(() => import("./components/layout/KeyboardShortcuts").then(m => ({ default: m.KeyboardShortcuts })));
const McpConnectModal = lazy(() => import("./components/layout/McpConnectModal").then(m => ({ default: m.McpConnectModal })));
const NewIssueModal = lazy(() => import("./components/kanban/NewIssueModal").then(m => ({ default: m.NewIssueModal })));
const IssueDetailModal = lazy(() => import("./components/issues/IssueDetailModal").then(m => ({ default: m.IssueDetailModal })));

type IssueSelection = { issue: Issue; project?: Project; workspaceId: string };

function accentStyle(hex:string):React.CSSProperties {
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
  const max=Math.max(r,g,b), min=Math.min(r,g,b), delta=max-min, light=(max+min)/2;
  const hue=delta===0?0:max===r?(g-b)/delta:max===g?(b-r)/delta+2:(r-g)/delta+4;
  const saturation=delta===0?0:delta/(1-Math.abs(2*light-1));
  const color=`${(hue*60+360)%360} ${saturation*100}% ${light*100}%`;
  const linear=[r,g,b].map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
  const luminance=linear[0]*0.2126+linear[1]*0.7152+linear[2]*0.0722;
  return {"--brand-hue":String((hue*60+360)%360),"--brand-saturation":`${saturation*100}%`,"--brand-lightness":`${light*100}%`,"--brand-color":color,"--brand-foreground":luminance>0.179?"0 0% 0%":"0 0% 100%"} as React.CSSProperties;
}
export default function ProtectedLayout() {
  const { user, isLoading } = useAuth();
  const workflow=useWorkflow();
  const cfg=useConfiguration().data?.configuration;
  const { currentProject,currentWorkspace } = useWorkspace();
  const projectName = currentProject?.name;
  useEffect(() => {
    if (user) document.title = projectName ? `Kanbrix | ${projectName}` : "Kanbrix";
  }, [projectName, user]);
  const [isCreateIssueOpen, setIsCreateIssueOpen] = useState(false);
  const [initialStatusId, setInitialStatusId] = useState<string | undefined>();
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const closeCommandPalette = useCallback(() => setIsCommandPaletteOpen(false), []);
  const [isKeyboardShortcutsOpen, setIsKeyboardShortcutsOpen] = useState(false);
  const [isMcpConnectOpen, setIsMcpConnectOpen] = useState(false);
  const [issueSelection, setIssueSelection] = useState<IssueSelection | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    window.innerWidth < 768 || localStorage.getItem("kanbrix-nav-compact") === "true");

  function changeSidebarCollapsed(collapsed: boolean) {
    if (window.innerWidth >= 768) localStorage.setItem("kanbrix-nav-compact", String(collapsed));
    setSidebarCollapsed(collapsed);
  }

  const client = useQueryClient();
  const refreshIssueViews = useCallback(() => {
    for (const key of ["dashboard-issues", "my-work", "workspace-activity", "board-issues", "project-labels", "get"]) {
      void client.invalidateQueries({queryKey: key === "get" ? [key, "/api/v1/projects/{project}/report"] : [key]});
    }
    setRefreshKey(key => key + 1);
  }, [client]);

  const navigate = useNavigate();
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const isLinkedIssuePage = useMatch("/issues/:issueId") !== null;
  const linkedIssueId = issueIdFromLink(location.pathname, location.search);
  const linkedComment = search.get("comment");
  const linkedCommentId = isUuid(linkedComment) ? linkedComment.toLowerCase() : undefined;
  const linkedIssue = useQuery({
    queryKey: ["linked-issue", user?.id, linkedIssueId],
    queryFn: async () => {
      const issue = await api.issues.get(linkedIssueId!);
      const project = await api.projects.get(issue.project_id);
      const workspace = await api.workspaces.get(project.workspace_id);
      return { issue, project, workspace };
    },
    enabled: !!user && isLinkedIssuePage && !!linkedIssueId,
  });
  const linkedIssueUnavailable = linkedIssue.error instanceof ApiError &&
    [401, 403, 404].includes(linkedIssue.error.status);
  const linkedIssueData = linkedIssueUnavailable ? undefined : linkedIssue.data;
  const isDocsPage = useMatch("/docs") !== null;
  const docsProjectParam = isDocsPage ? search.get("project") : null;
  const docsProjectId = isUuid(docsProjectParam) ? docsProjectParam.toLowerCase() : null;
  const linkedDocsProject = useQuery({
    queryKey: ["linked-docs-project", user?.id, docsProjectId],
    queryFn: async () => {
      const project = await api.projects.get(docsProjectId!);
      const workspace = await api.workspaces.get(project.workspace_id);
      return { project, workspace };
    },
    enabled: !!user && !!docsProjectId,
    retry: (count, error) => count < 2 && !(error instanceof ApiError && [401, 403, 404].includes(error.status)),
  });
  const isProjectsPage = useMatch("/projects") !== null;
  const isSettingsPage = useMatch("/settings") !== null;
  const isMyWorkPage = useMatch("/my-work") !== null;
  const routesKey = isProjectsPage || isSettingsPage || isMyWorkPage
    ? currentWorkspace?.id
    : `${currentWorkspace?.id}/${currentProject?.id}`;

  const workspaceId = currentWorkspace?.id;
  let detailProject: Project | null = null;
  if (isLinkedIssuePage && linkedIssueData) {
    detailProject = linkedIssueData.project;
  } else if (!isLinkedIssuePage && issueSelection && issueSelection.workspaceId === workspaceId) {
    if (currentProject?.id === issueSelection.issue.project_id) {
      detailProject = currentProject;
    } else if (isMyWorkPage && issueSelection.project?.id === issueSelection.issue.project_id) {
      detailProject = issueSelection.project;
    }
  }
  const selectedIssue = isLinkedIssuePage
    ? linkedIssueData?.issue
    : detailProject ? issueSelection?.issue : undefined;

  useEffect(() => {
    if (issueSelection && (isLinkedIssuePage || !detailProject)) {
      setIssueSelection(current => current === issueSelection ? null : current);
    }
  }, [issueSelection, detailProject, isLinkedIssuePage]);
  useEffect(() => {
    void location.pathname;
    void location.search;
    window.scrollTo(0, 0);
    document.documentElement.scrollLeft = 0;
    document.body.scrollLeft = 0;
    const content = document.getElementById("workspace-content");
    if (content) content.scrollLeft = 0;
  }, [location.pathname, location.search]);

  useEffect(() => {
    void currentProject?.id;
    void currentWorkspace?.id;
    setIsCreateIssueOpen(false);
  }, [currentProject?.id, currentWorkspace?.id]);

  function openIssueDetails(issue: Issue, project?: Project) {
    if (!workspaceId || (project && project.workspace_id !== workspaceId)) return;
    setIssueSelection({ issue, project, workspaceId });
  }

  function updateSelectedIssue(issue: Issue) {
    if (isLinkedIssuePage) {
      client.setQueryData<typeof linkedIssue.data>(["linked-issue", user?.id, linkedIssueId], current =>
        current?.issue.id === issue.id ? { ...current, issue } : current);
      return;
    }
    setIssueSelection(current => current?.issue.id === issue.id ? { ...current, issue } : current);
  }

  function closeSelectedIssue() {
    setIssueSelection(null);
    if (isLinkedIssuePage) navigate("/kanban", { replace: true });
  }

  useEffect(()=>{
    let chordDeadline = 0;

    function shortcut(e:KeyboardEvent){
      if(e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !user || (e.target instanceof Element && e.target.closest("input,textarea,select,[contenteditable=true]")))return;
      const now = performance.now();
      const pendingGKey = now < chordDeadline;
      chordDeadline = 0;

      if(e.key==="." && !isCommandPaletteOpen && !isCreateIssueOpen && !selectedIssue && !document.querySelector("dialog[open],[role=dialog]")){
        e.preventDefault();
        setIsCommandPaletteOpen(true);
        return;
      }

      if(e.key==="c" && currentProject && !isCommandPaletteOpen && !isCreateIssueOpen && !selectedIssue && !document.querySelector("dialog[open],[role=dialog]")){
        e.preventDefault();
        setInitialStatusId(undefined);
        setIsCreateIssueOpen(true);
        return;
      }

      if(e.key==="g" && !isCommandPaletteOpen && !isCreateIssueOpen && !selectedIssue && !document.querySelector("dialog[open],[role=dialog]")){
        e.preventDefault();
        chordDeadline = now + 500;
        return;
      }

      if(pendingGKey){
        switch(e.key){
          case "k": e.preventDefault(); navigate("/kanban"); return;
          case "b": e.preventDefault(); navigate("/backlog"); return;
          case "p": e.preventDefault(); navigate("/projects"); return;
          case "d": e.preventDefault(); navigate("/dashboard"); return;
          case "m": e.preventDefault(); navigate("/members"); return;
        }
        return;
      }

      if(e.key==="/" && !isCommandPaletteOpen && !isCreateIssueOpen && !selectedIssue && !document.querySelector("dialog[open],[role=dialog]")){
        e.preventDefault();
        setIsCommandPaletteOpen(true);
        return;
      }
    }
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut);
  },[user,currentProject,selectedIssue,isCreateIssueOpen,isCommandPaletteOpen,navigate]);
  const handleOpenCreateIssue = useCallback((statusId?: string) => {
    setInitialStatusId(statusId);
    setIsCreateIssueOpen(true);
  }, []);

  const statuses = useMemo(
    () =>
      workflow.data?.columns.map((c, i) => ({
        ...c,
        category: c.category as import("./types").IssueStatus["category"],
        position: i * 1000,
      })) ?? currentProject?.statuses ?? [],
    [workflow.data?.columns, currentProject?.statuses],
  );

  if (isLoading) {
    return (
      <ProjectSpinner
        fullScreen
        message="Loading Kanbrix…"
        subMessage={currentWorkspace ? `Connecting to ${currentWorkspace.name}` : "Initializing your workspace"}
      />
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={linkedIssueId ? { issueId: linkedIssueId } : undefined} />;
  }

  if (linkedIssueId && !isLinkedIssuePage) {
    return <Navigate to={issuePath(linkedIssueId)} replace />;
  }

  const brandColor = currentProject?.theme_color || cfg?.accent || "";
  const branded = Boolean(brandColor && /^#[0-9a-fA-F]{6}$/.test(brandColor));

  return (
    <div style={branded ? accentStyle(brandColor) : undefined}
      className={`app-shell-lock flex h-dvh w-full flex-col overscroll-none bg-background text-foreground [--sidebar-width:theme(spacing.14)] ${sidebarCollapsed ? "" : "md:[--sidebar-width:theme(spacing.56)] lg:[--sidebar-width:theme(spacing.64)]"} ${branded ? "workspace-brand" : ""}`}>
        <a href="#workspace-content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3">Skip to workspace content</a>
        <Header
          sidebarCollapsed={sidebarCollapsed}
          onOpenCreateIssue={() => handleOpenCreateIssue()}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
          onOpenKeyboardShortcuts={() => setIsKeyboardShortcutsOpen(true)}
          onOpenMcpConnect={() => setIsMcpConnectOpen(true)}
        />
        <OfflineBanner />
      <div className="app-shell-lock flex flex-1 min-h-0">
        <Sidebar collapsed={sidebarCollapsed} onCollapsedChange={changeSidebarCollapsed} />
        <main id="workspace-content" tabIndex={-1} className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain px-4 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-6 [scrollbar-gutter:stable]">
          <Suspense fallback={<ProjectSpinner size="sm" message="Loading page…" />}>
            <Routes key={routesKey}>
              <Route
                path="/dashboard"
                element={
                  <DashboardPage
                    onOpenCreateIssue={() => handleOpenCreateIssue()}
                    onSelectIssue={openIssueDetails}
                  />
                }
              />
              <Route
                path="/kanban"
                element={
                  <KanbanPage
                    onIssueClick={openIssueDetails}
                    onAddIssueToStatus={(statusId) => handleOpenCreateIssue(statusId)}
                    onIssueCreated={refreshIssueViews}
                  />
                }
              />
              <Route
                path="/backlog"
                element={
                  workflow.data?.sprints===false ? <Navigate to="/kanban" replace/> : <BacklogPage key={refreshKey}
                    onIssueClick={openIssueDetails}
                    onOpenNewIssue={() => handleOpenCreateIssue()}
                  />
                }
              />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/code" element={<CodePage />} />
              <Route path="/packages" element={<PackagesPage />} />
              <Route path="/service-desk" element={<ServiceDeskPage />} />
              <Route path="/assets" element={<AssetsPage />} />
              <Route path="/docs" element={
                docsProjectParam === null
                  ? <ProjectDocsPage key={currentProject?.id} />
                  : docsProjectId && linkedDocsProject.isPending
                    ? <ProjectSpinner size="sm" message="Loading project docs…" />
                    : linkedDocsProject.isSuccess
                      ? <ProjectScope project={linkedDocsProject.data.project} workspace={linkedDocsProject.data.workspace}>
                          <ProjectDocsPage key={docsProjectId} />
                        </ProjectScope>
                      : <div className="space-y-3">
                          <p role="alert">This project’s docs are unavailable.</p>
                          <Link className="text-sm font-medium text-primary underline" to="/docs">Go to project docs</Link>
                        </div>
              } />
              <Route path="/issues/:issueId" element={
                linkedIssueId && linkedIssue.isPending
                  ? <ProjectSpinner size="sm" message="Loading issue…" />
                  : <div className="space-y-3">
                      {(!linkedIssueId || (linkedIssue.isError && !linkedIssueData)) && (
                        <p role="alert">{linkedIssueId && !linkedIssueUnavailable
                          ? "Could not load this issue. Try opening the link again."
                          : "This issue is unavailable or you don’t have access."}</p>
                      )}
                      <Link className="text-sm font-medium text-primary underline" to="/kanban">Go to Kanban board</Link>
                    </div>
              } />
              <Route path="/my-work" element={<MyWorkPage onSelectIssue={openIssueDetails} />} />
              <Route path="/portfolio" element={<PortfolioPage />} />
              <Route path="/members" element={<MembersPage />} />
              <Route path="/settings" element={<SettingsPage onOpenMcpConnect={() => setIsMcpConnectOpen(true)} />} />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Suspense>
        </main>
      </div>

      <AnimatePresence>
        {isCreateIssueOpen && (
          <Suspense key="create-issue" fallback={null}>
            <NewIssueModal key={currentProject?.id}
              isOpen={isCreateIssueOpen}
              onClose={() => setIsCreateIssueOpen(false)}
              statuses={statuses}
              initialStatusId={initialStatusId}
              initialBoardId={search.get("board") ?? undefined}
              onSuccess={refreshIssueViews}
            />
          </Suspense>
        )}

        {selectedIssue && detailProject && (
          <Suspense key={selectedIssue.id} fallback={null}>
            <ProjectScope project={detailProject} workspace={isLinkedIssuePage ? linkedIssueData?.workspace : undefined}>
            <IssueDetailModal
              key={selectedIssue.id}
              isOpen={Boolean(selectedIssue)}
              onClose={closeSelectedIssue}
              issue={selectedIssue}
              linkedCommentId={isLinkedIssuePage ? linkedCommentId : undefined}
              onConnectCodingTool={() => setIsMcpConnectOpen(true)}
              statuses={detailProject.id === currentProject?.id && !isLinkedIssuePage ? statuses : detailProject.statuses ?? []}
              onIssueUpdated={(updated) => {
                updateSelectedIssue(updated);
                refreshIssueViews();
              }}
              onIssueDeleted={() => {
                closeSelectedIssue();
                if (isLinkedIssuePage) client.removeQueries({ queryKey: ["linked-issue", user?.id, linkedIssueId], exact: true });
                refreshIssueViews();
              }}
            />
            </ProjectScope>
          </Suspense>
        )}

        <Suspense key="command-palette" fallback={null}>
          <CommandPalette
            onToggle={() => setIsCommandPaletteOpen(open => !open)}
            isOpen={isCommandPaletteOpen}
            onClose={closeCommandPalette}
          />
        </Suspense>

        {isKeyboardShortcutsOpen && (
          <Suspense key="keyboard-shortcuts" fallback={null}>
            <KeyboardShortcuts
              isOpen={isKeyboardShortcutsOpen}
              onClose={() => setIsKeyboardShortcutsOpen(false)}
            />
          </Suspense>
        )}

        {isMcpConnectOpen && (
          <Suspense key="mcp-connect" fallback={null}>
            <McpConnectModal
              isOpen={isMcpConnectOpen}
              onClose={() => setIsMcpConnectOpen(false)}
            />
          </Suspense>
        )}
      </AnimatePresence>
    </div>
  );
}

