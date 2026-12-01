import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { getEnv } from "@/lib/env";
import * as schema from "./schema";

type SqlClient = ReturnType<typeof postgres>;
type Database = PostgresJsDatabase<typeof schema>;

let sqlClient: SqlClient | undefined;
let database: Database | undefined;

/**
 * Singleton postgres.js client + Drizzle database.
 *
 * `prepare: false` keeps compatibility with Neon's PgBouncer-backed pooled URL.
 * The same driver is used against local Postgres in development and tests.
 */
export function getDb(): Database {
  if (database) return database;

  const env = getEnv();
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required to connect to Postgres.");
  }

  sqlClient = postgres(env.DATABASE_URL, {
    prepare: false,
    max: 5,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  });
  database = drizzle(sqlClient, { schema });
  return database;
}

export function getSqlClient(): SqlClient {
  getDb();
  if (!sqlClient) throw new Error("Postgres client was not initialised.");
  return sqlClient;
}

export async function closeDb(): Promise<void> {
  if (sqlClient) {
    await sqlClient.end({ timeout: 5 });
  }
  sqlClient = undefined;
  database = undefined;
}
