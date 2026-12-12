import { NextResponse } from "next/server";
import { getProviderStatuses } from "@/lib/providers/registry";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    // ProviderStatus carries metadata + configured flag only; never API keys.
    return NextResponse.json({ providers: getProviderStatuses() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load providers";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
