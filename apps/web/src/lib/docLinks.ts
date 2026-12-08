export function projectDocPath(projectId: string, docId: string) {
  return `/docs?${new URLSearchParams({ project: projectId, doc: docId }).toString()}`;
}
