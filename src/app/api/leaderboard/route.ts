import { NextResponse } from "next/server";
import { getRepository } from "@/lib/db/repository";
import { buildLeaderboard } from "@/lib/engine/aggregator";
import type { ProviderId, VerificationSource } from "@/lib/domain/types";
import { PROVIDER_IDS } from "@/lib/providers/types";

export const dynamic = "force-dynamic";

function isProviderId(value: string): value is ProviderId {
  return PROVIDER_IDS.includes(value as ProviderId);
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const providerParam = url.searchParams.get("provider") ?? "";
    const familyParam = url.searchParams.get("family") ?? "";
    const verificationParam = url.searchParams.get("verification") ?? "";
    const sortByParam = url.searchParams.get("sortBy") ?? undefined;
    const sortDirParam = url.searchParams.get("sortDir") ?? undefined;

    if (providerParam.length > 0 && !isProviderId(providerParam)) {
      return NextResponse.json(
        { error: `Unknown provider "${providerParam}"` },
        { status: 400 }
      );
    }
    if (
      verificationParam.length > 0 &&
      verificationParam !== "all" &&
      verificationParam !== "independently_verified" &&
      verificationParam !== "externally_reported"
    ) {
      return NextResponse.json(
        { error: `Unknown verification filter "${verificationParam}"` },
        { status: 400 }
      );
    }
    if (
      sortDirParam !== undefined &&
      sortDirParam !== "asc" &&
      sortDirParam !== "desc"
    ) {
      return NextResponse.json(
        { error: `Unknown sortDir "${sortDirParam}" (expected "asc" or "desc")` },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const data = buildLeaderboard(repo, {
      ...(providerParam.length > 0 ? { providerId: providerParam as ProviderId } : {}),
      ...(familyParam.length > 0 ? { family: familyParam } : {}),
      ...(verificationParam.length > 0
        ? { verification: verificationParam as VerificationSource | "all" }
        : {}),
      ...(sortByParam !== undefined ? { sortBy: sortByParam } : {}),
      ...(sortDirParam !== undefined ? { sortDir: sortDirParam } : {}),
    });
    return NextResponse.json(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load leaderboard";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
