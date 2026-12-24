import type {AssetContext, PackState} from "./index.js";

export interface TestIcon {
  type: string;
  name: string;
  /** Where the library lists the icon. Needed for a type such as `tool`, which belongs to `item`. */
  category?: string;
  /** The side of the square in pixels. The largest size of the category if omitted. */
  size?: number;
  /** Red, green, blue and alpha from 0 to 255. Follows from the name if omitted. */
  color?: readonly [number, number, number, number];
}

type Hooks = NonNullable<AssetContext["controller"]["hooks"]>;
type Hook = NonNullable<Hooks["shutdown"]> & {invoke(...args: unknown[]): Promise<unknown>};
export interface TestLibrary {
  /** Pass this to `AssetLibrary.connect`, or merge it into the context of your own plugin. */
  context: AssetContext & {
    logger: {warn(message: string): void};
    controller: {
      hooks: Record<keyof Hooks, Hook>;
      modPacks: Map<number, unknown>;
      instances: Map<number, unknown>;
    };
    plugins: {checkEnabled(name: string): boolean; waitFor(name: string): Promise<unknown>};
  };
  /** What the Asset Library plugin returns. Use it if your tests have their own list of plugins. */
  plugin: {assetLibraryProvider: object};
  /** What reached the log. */
  warnings: string[];
  /** Replace all icons, as when the controller's default mod pack changed. */
  publish(icons: readonly TestIcon[]): void;
  /** Take all icons away. */
  withdraw(options?: {state?: PackState; reason?: string}): void;
  /** Let every read fail while the icons stay published, as during an outage of the service. */
  interrupt(error?: Error): void;
  restore(): void;
  /** Stop the controller. */
  stop(): Promise<void>;
}

/** The library with generated pictures and nothing else around it. It needs no Clusterio, service or Factorio. */
export function createTestLibrary(options?: {icons?: readonly TestIcon[]; packId?: number}): TestLibrary;
