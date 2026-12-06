declare global {
  interface EventContext<
    Env = unknown,
    P extends string = string,
    Data = Record<string, unknown>,
  > {
    request: Request;
    env: Env;
    params: Record<P, string | string[]>;
    data: Data;
    waitUntil(promise: Promise<unknown>): void;
    next(input?: Request | string, init?: RequestInit): Promise<Response>;
  }

  type PagesFunction<
    Env = unknown,
    P extends string = string,
    Data = Record<string, unknown>,
  > = (context: EventContext<Env, P, Data>) => Response | Promise<Response>;

  interface CacheStorage {
    default: Cache;
  }
}

export {};
