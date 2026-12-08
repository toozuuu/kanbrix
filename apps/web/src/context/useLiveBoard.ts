import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLiveRefresh } from "../lib/useWebSocket";
import type { PresenceUser } from "../types";

export function useLiveBoard(project: string | undefined, user: string | undefined): PresenceUser[] {
  const client = useQueryClient();
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);

  useEffect(() => {
    void project;
    void user;
    setPresenceUsers([]);
  }, [project, user]);

  useLiveRefresh(
    project ? `/api/v1/projects/${project}/live` : undefined,
    user,
    () => {
      void client.invalidateQueries({ queryKey: ["board-issues", user, project] });
      void client.invalidateQueries({ queryKey: ["project-workflow", project] });
    },
    setPresenceUsers,
  );

  return presenceUsers;
}
