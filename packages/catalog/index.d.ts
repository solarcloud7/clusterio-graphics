/// <reference types="node" />
export type Scope = { packId: number; revision: string };
export type Icon = { width: number; height: number; png: Buffer };
export interface Reader {
  getIcon(type: string, name: string): Icon | undefined;
  getSignalIcon(signal: {type?: string; name: string}): Icon | undefined;
}
export type LegacyIcon = {
  type?: string;
  name: string;
  icon?: {x: number; y: number; size: number};
};
export const limits: Readonly<Record<string, number>>;
export const maxPixels: number;
export function digest(data: Uint8Array): string;
export function openCatalog(directory: string, scope: Scope): Promise<Reader>;
export function openLegacy(metadata: Record<string, LegacyIcon[]>, png: Buffer): Reader;
export function validateIndex(index: unknown, scope: Scope): void;
