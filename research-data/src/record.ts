export type Dict = Record<string, unknown>;
export const record = (value: unknown): Dict | undefined => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Dict : undefined;
