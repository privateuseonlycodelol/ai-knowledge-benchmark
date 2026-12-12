import { NextResponse } from "next/server";
import { getRepository } from "@/lib/db/repository";
import { buildOverview } from "@/lib/engine/aggregator";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const repo = getRepository();
    return NextResponse.json(buildOverview(repo));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load overview";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
