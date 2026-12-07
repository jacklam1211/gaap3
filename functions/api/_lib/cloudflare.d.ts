declare global {
  interface D1Meta {
    duration?: number;
    size_after?: number;
    rows_read?: number;
    rows_written?: number;
    last_row_id?: number;
    changed_db?: boolean;
    changes?: number;
  }

  interface D1Result<T = Record<string, unknown>> {
    results: T[];
    success: boolean;
    meta: D1Meta;
    error?: string;
  }

  interface D1PreparedStatement {
    bind(...values: unknown[]): D1PreparedStatement;
    first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
    run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
    raw<T = unknown[]>(): Promise<T[]>;
  }

  interface D1Database {
    prepare(query: string): D1PreparedStatement;
    batch<T = Record<string, unknown>>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]>;
    exec(query: string): Promise<{ count: number; duration: number }>;
  }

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
