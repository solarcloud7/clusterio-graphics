/// <reference types="node" />
export interface Sources {
  readTexture(ref: string): Promise<Buffer | undefined>;
  close(): Promise<void>;
}
export function openSources(roots: Record<string, string>): Sources;
