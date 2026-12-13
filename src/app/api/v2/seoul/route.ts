import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import type {
  BaselineEvaluationSummary,
  CityDataPack,
  HygieneReport,
  V2BenchmarkItem,
} from "@/lib/v2/types";
import { FAILURE_MODES, OPERATIONAL_GLOSSARY } from "@/lib/v2/types";

export const dynamic = "force-dynamic";

export interface V2ModelEvaluationResult extends BaselineEvaluationSummary {
  runId: string;
  provider: string;
  modelId: string;
  effort: string;
  answeredCount: number;
  totalItems: number;
  familyScoresPct: {
    A_constrained_ranking: number;
    B_counterfactual_flip: number;
    C_numeric_interval: number;
    D_short_answer_or_nearmiss: number;
    E_false_premise_twin: number;
  };
  splitCompositePct: {
    public_dev: number;
    private_holdout: number;
  };
}

export interface V2SeoulPayload {
  available: boolean;
  cityDataPack: CityDataPack;
  hygieneReport: HygieneReport;
  baselines: BaselineEvaluationSummary[];
  modelResults: V2ModelEvaluationResult[];
  modelResultsGeneratedAt: string | null;
  manifest: {
    version: string;
    totalItems: number;
    publicDevCount: number;
    privateHoldoutCount: number;
    clusterCount: number;
    datasetSha256: string;
    canaryGuid: string;
    generatedAt: string;
    dongTiers: { head: number; mid: number; tail: number };
    familyCounts: Record<string, number>;
    privateHoldoutCommitmentsCount: number;
  };
  sampleItemsByFamily: Record<string, V2BenchmarkItem[]>;
  failureModes: typeof FAILURE_MODES;
  glossary: typeof OPERATIONAL_GLOSSARY;
  hasCroissantMetadata: boolean;
}

interface RawManifest {
  version?: string;
  itemCount?: number;
  clusterCount?: number;
  canaryGuid?: string;
  generatedAt?: string;
  splitCounts?: { public_dev?: number; private_holdout?: number };
  dongTiers?: { head: number; mid: number; tail: number };
  familyCounts?: Record<string, number>;
  hashes?: { datasetSha256?: string };
  privateHoldoutAnswerCommitments?: { count?: number };
}

export async function GET(): Promise<NextResponse> {
  try {
    const dir = path.join(process.cwd(), "benchmarks", "seoul-livability-v2");
    const packPath = path.join(dir, "city-data-pack.json");
    const hygienePath = path.join(dir, "hygiene-report.json");
    const baselinesPath = path.join(dir, "baselines-report.json");
    const manifestPath = path.join(dir, "questions-full-manifest.json");
    const publicDevPath = path.join(dir, "questions-public-dev.jsonl");
    const croissantPath = path.join(dir, "croissant-metadata.json");
    const modelResultsPath = path.join(dir, "model-results.json");

    if (
      !existsSync(packPath) ||
      !existsSync(hygienePath) ||
      !existsSync(baselinesPath) ||
      !existsSync(manifestPath)
    ) {
      return NextResponse.json(
        { available: false, error: "Seoul v2 artifacts not yet generated." },
        { status: 404 }
      );
    }

    const cityDataPack = JSON.parse(readFileSync(packPath, "utf8")) as CityDataPack;
    const hygieneReport = JSON.parse(readFileSync(hygienePath, "utf8")) as HygieneReport;
    const baselinesRaw = JSON.parse(readFileSync(baselinesPath, "utf8")) as
      | BaselineEvaluationSummary[]
      | { baselines: BaselineEvaluationSummary[] };
    const baselines = Array.isArray(baselinesRaw)
      ? baselinesRaw
      : baselinesRaw.baselines;
    const rawManifest = JSON.parse(readFileSync(manifestPath, "utf8")) as RawManifest;

    const sampleItemsByFamily: Record<string, V2BenchmarkItem[]> = {};
    if (existsSync(publicDevPath)) {
      const lines = readFileSync(publicDevPath, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        const item = JSON.parse(line) as V2BenchmarkItem;
        const bucket = (sampleItemsByFamily[item.taskFamily] ??= []);
        if (bucket.length < 3) {
          bucket.push(item);
        }
      }
    }

    let modelResults: V2ModelEvaluationResult[] = [];
    let modelResultsGeneratedAt: string | null = null;
    if (existsSync(modelResultsPath)) {
      const parsedModels = JSON.parse(readFileSync(modelResultsPath, "utf8")) as {
        generatedAt?: string;
        models?: V2ModelEvaluationResult[];
      };
      modelResults = Array.isArray(parsedModels.models) ? parsedModels.models : [];
      modelResultsGeneratedAt = parsedModels.generatedAt ?? null;
    }

    const payload: V2SeoulPayload = {
      available: true,
      cityDataPack,
      hygieneReport,
      baselines,
      modelResults,
      modelResultsGeneratedAt,
      manifest: {
        version: rawManifest.version ?? "2.0.0",
        totalItems: rawManifest.itemCount ?? hygieneReport.gate1StatelessAndGlossary.totalItems,
        publicDevCount:
          rawManifest.splitCounts?.public_dev ??
          hygieneReport.gate4CanaryAndChecksum.splitCounts.public_dev,
        privateHoldoutCount:
          rawManifest.splitCounts?.private_holdout ??
          hygieneReport.gate4CanaryAndChecksum.splitCounts.private_holdout,
        clusterCount:
          rawManifest.clusterCount ?? hygieneReport.gate4CanaryAndChecksum.clusterCount,
        datasetSha256: rawManifest.hashes?.datasetSha256 ?? hygieneReport.datasetSha256,
        canaryGuid: rawManifest.canaryGuid ?? hygieneReport.canaryGuid,
        generatedAt: rawManifest.generatedAt ?? hygieneReport.generatedAt,
        dongTiers: rawManifest.dongTiers ?? { head: 20, mid: 20, tail: 20 },
        familyCounts:
          rawManifest.familyCounts ?? hygieneReport.gate4CanaryAndChecksum.taskFamilyCounts,
        privateHoldoutCommitmentsCount:
          rawManifest.privateHoldoutAnswerCommitments?.count ?? 0,
      },
      sampleItemsByFamily,
      failureModes: FAILURE_MODES,
      glossary: OPERATIONAL_GLOSSARY,
      hasCroissantMetadata: existsSync(croissantPath),
    };

    return NextResponse.json(payload);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load AtlasEval v2 Seoul artifacts";
    return NextResponse.json({ available: false, error: message }, { status: 500 });
  }
}
