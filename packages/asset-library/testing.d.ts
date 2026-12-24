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
  /** Let every read fail as if the service gave this error. The default is an outage, during which the icons stay
   *  published and pixels that were downloaded before stay readable. An error with the `status` 401, 403 or 409
   *  is a refusal, and the next read takes all icons away. */
  interrupt(error?: Error & {status?: number}): void;
  /** Let the service answer again. Icons that a refusal took away are published again. */
  restore(): void;
  /** Stop the controller. */
  stop(): Promise<void>;
}

/** The library with generated pictures and nothing else around it. It needs no Clusterio, service or Factorio. */
export function createTestLibrary(options?: {icons?: readonly TestIcon[]; packId?: number}): TestLibrary;
