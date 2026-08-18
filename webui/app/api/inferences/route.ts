import { desc, eq } from "drizzle-orm";
import { getDb } from "../../../db";
import { inferenceRecords } from "../../../db/schema";

const PIXEL_COUNT = 16 * 18;

function encodePixels(pixels: number[]) {
  return pixels.map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("");
}

function decodePixels(hex: string) {
  return Array.from({ length: PIXEL_COUNT }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
}

function serialize(row: typeof inferenceRecords.$inferSelect) {
  return { ...row, pixels: decodePixels(row.pixelsHex), pixelsHex: undefined };
}

export async function GET() {
  try {
    const rows = await getDb().select().from(inferenceRecords).orderBy(desc(inferenceRecords.createdAt)).limit(12);
    return Response.json({ records: rows.map(serialize) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to load inference records" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const payload = await request.json() as { id?: string; createdAt?: string; result?: number; label?: number | null; pixels?: number[]; source?: string };
    if (!payload.id || !Number.isInteger(payload.result) || !Array.isArray(payload.pixels) || payload.pixels.length !== PIXEL_COUNT) {
      return Response.json({ error: "Invalid inference record" }, { status: 400 });
    }
    const record = {
      id: payload.id,
      createdAt: payload.createdAt ?? new Date().toISOString(),
      result: payload.result as number,
      label: Number.isInteger(payload.label) ? payload.label : null,
      source: payload.source === "raw" ? "raw" : "model",
      pixelsHex: encodePixels(payload.pixels),
    };
    await getDb().insert(inferenceRecords).values(record).onConflictDoNothing();
    return Response.json({ record: { ...record, pixels: payload.pixels, pixelsHex: undefined } }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to save inference record" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const payload = await request.json() as { id?: string; label?: number | null };
    if (!payload.id || (payload.label !== null && (!Number.isInteger(payload.label) || payload.label < 0 || payload.label > 9))) {
      return Response.json({ error: "Invalid label" }, { status: 400 });
    }
    await getDb().update(inferenceRecords).set({ label: payload.label }).where(eq(inferenceRecords.id, payload.id));
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to label inference record" }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    await getDb().delete(inferenceRecords);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to clear inference records" }, { status: 500 });
  }
}
