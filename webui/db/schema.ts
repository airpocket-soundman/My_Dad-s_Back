import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const inferenceRecords = sqliteTable("inference_records", {
  id: text("id").primaryKey(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  result: integer("result").notNull(),
  label: integer("label"),
  source: text("source").notNull().default("model"),
  pixelsHex: text("pixels_hex").notNull(),
});
