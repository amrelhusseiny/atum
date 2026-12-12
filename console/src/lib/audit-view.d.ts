// Types for audit-view.js, which stays plain JavaScript so the unit tests can
// import it in node without a build step.

export type AuditRecord = {
  at: string;
  actor: string;
  action: string;
  detail: string;
  target?: string;
  status?: string;
  via?: string;
};

export type Group = { id: string; label: string; match: (action: string) => boolean };

export type ViewOptions = {
  group?: string;
  actor?: string;
  query?: string;
  page?: number;
  pageSize?: number;
};

export type Page = {
  matched: number;
  pages: number;
  page: number;
  pageSize: number;
  rows: AuditRecord[];
};

export const PAGE_SIZE: number;
export const PAGE_SIZE_NARROW: number;
export function pageSizeFor(width: number): number;
export const GROUPS: Group[];
export function when(at: string, now?: number): string;
export function stamp(at: string): string;
export function tone(action: string): "accent" | "signal" | "chip" | undefined;
export function searchable(record: AuditRecord): string;
export function view(records: AuditRecord[], options?: ViewOptions): Page;
