import { useQueryClient } from "@tanstack/react-query";
import { useLiveRefresh } from "../lib/useWebSocket";

export function useLiveBoard(project: string | undefined, user: string | undefined) {
  const client = useQueryClient();
  useLiveRefresh(project ? `/api/v1/projects/${project}/live` : undefined, user, () => {
    void client.invalidateQueries({ queryKey: ["board-issues", user, project] });
    void client.invalidateQueries({ queryKey: ["project-workflow", project] });
  });
}
