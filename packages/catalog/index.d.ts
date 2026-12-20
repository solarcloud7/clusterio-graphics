/// <reference types="node" />
import type {IconName, InventoryIcon, Pixels} from "./core.js";
export * from "./core.js";
export type Scope = { packId: number; revision: string };
export type Icon = { width: number; height: number; png: Buffer };
export interface Reader {
  getPixels(type: string, name: string): Pixels | undefined;
  listIcons(category: string): IterableIterator<IconName>;
  getCategoryIcon(category: string, name: string): Icon | undefined;
  inventoryV1(categories: readonly string[]): InventoryIcon[];
  getIcon(type: string, name: string): Icon | undefined;
  getSignalIcon(signal: {type?: string; name: string}): Icon | undefined;
}
export type LegacyIcon = {
  type?: string;
  name: string;
  icon?: {x: number; y: number; size: number};
};
export const limits: Readonly<Record<string, number>>;
export function digest(data: Uint8Array): string;
export function openCatalog(directory: string, scope: Scope & {fingerprint?: string}):
  Promise<Reader & {readonly fingerprint: string}>;
export function openLegacy(metadata: Record<string, LegacyIcon[]>, png: Buffer): Reader;
export function openLegacy(metadata: unknown, png: Buffer, options: {tolerant: true}): Reader;
export function validateIndex(index: unknown, scope: Scope): void;
