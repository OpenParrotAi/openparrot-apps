export interface Project { projectId: string; name: string; goal: string; instructions: string; archived: boolean; folderPath: string; updatedAt: string; revision: number }
export interface ProjectWrite { name: string; goal: string; instructions: string; archived: boolean; revision?: number }
export interface ProjectSource { path: string; status: string; version?: string }
export interface ProjectSourceAssignment { previousPath: string; path: string }
export interface ProjectSection { path: string; version: string; offset: number; text: string; reference: string; score: number }
export interface ProjectSearchResult { mode: string; sections: ProjectSection[]; incomplete: boolean; notice?: string }
export interface ProjectIndexStatus { state: string; documents: number; sections: number; lastIndexedAt?: string }
export interface ProjectFolderStatus { folderPath: string; status: 'ready' | 'missing' | 'unavailable' }
export interface ProjectNote { operationId: string; title: string; content: string; chatSessionId?: string; messageId?: string; path?: string; expectedVersion?: string }
export interface ProjectEmbeddingConfig { provider: '' | 'LMStudio' | 'Ollama'; model: string; modelVersion: string; documentPrefix: string; queryPrefix: string; generation?: string }

// Use the same natural name order in chat groups and project assignment.
export function projectNameComparator(language: string) {
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
  return (left: Pick<Project, 'name' | 'projectId'>, right: Pick<Project, 'name' | 'projectId'>) =>
    collator.compare(left.name, right.name) || (left.projectId < right.projectId ? -1 : left.projectId > right.projectId ? 1 : 0);
}
