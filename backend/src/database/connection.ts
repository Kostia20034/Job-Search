/*
 * The connection to the database
 *
 * In plain words: opens the line to the database where jobs and applications are stored. All other
 * files share it.
 */

import "dotenv/config";
import pg from "pg";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is missing from .env");
}

// Up to 10 connections that are used again and again, which is faster than opening a new one each
// time
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10
});
