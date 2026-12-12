import type { BenchmarkDefinition, BenchmarkSlug } from "./types";

export const BENCHMARKS: readonly BenchmarkDefinition[] = [
  {
    slug: "mmlu-pro",
    name: "MMLU-Pro",
    shortName: "MMLU-Pro",
    weight: 0.35,
    description:
      "Broad academic and professional knowledge across 14 disciplines with 10-option multiple-choice questions designed to reduce guessing and increase reasoning depth over original MMLU.",
    format: "mcq",
    chanceBaseline: 0.1,
    officialSource: "https://huggingface.co/datasets/TIGER-Lab/MMLU-Pro",
    huggingFaceDataset: {
      dataset: "TIGER-Lab/MMLU-Pro",
      config: "default",
      split: "test",
      gated: false,
    },
    license: "Apache-2.0",
    citation:
      "Wang et al. (2024). MMLU-Pro: A More Robust and Challenging Multi-Task Language Understanding Benchmark.",
    gradingSummary:
      "Deterministic 10-choice letter extraction (A–J) via structured answer markers, final-line regex, and unambiguous option-text fallback. No LLM judge required.",
    limitations: [
      "Public test split may be partially present in newer pretraining corpora.",
      "Multiple-choice format measures recognition and elimination in addition to free recall.",
      "STEM and law questions are more heavily represented than pop culture or current affairs.",
    ],
    contaminationNotes:
      "Items are hashed with SHA-256 and tagged with dataset revision; option order can be audited against upstream test split.",
  },
  {
    slug: "simpleqa-verified",
    name: "SimpleQA Verified",
    shortName: "SimpleQA",
    weight: 0.3,
    description:
      "Short, fact-seeking questions with single, indisputable ground-truth answers designed to measure factual precision, calibration, and resistance to hallucination.",
    format: "short-answer",
    chanceBaseline: 0.0,
    officialSource: "https://huggingface.co/datasets/basicv8vc/SimpleQA",
    huggingFaceDataset: {
      dataset: "basicv8vc/SimpleQA",
      config: "default",
      split: "test",
      gated: false,
    },
    license: "MIT",
    citation:
      "Wei et al. (2024). Measuring short-form factuality in large language models (OpenAI SimpleQA).",
    gradingSummary:
      "Deterministic normalized string, numeric, date, and alias matching combined with explicit abstention detection to separate factual errors (hallucinations) from honest uncertainty.",
    limitations: [
      "Focuses on static historical and encyclopedic facts rather than rapidly changing current affairs.",
      "Deterministic string normalization may occasionally under-credit unusual valid paraphrases unless aliases are provided.",
    ],
    contaminationNotes:
      "Abstention is explicitly permitted in the standardized prompt so models are evaluated on both accuracy and hallucination rate.",
  },
  {
    slug: "hle",
    name: "Humanity's Last Exam",
    shortName: "HLE",
    weight: 0.2,
    description:
      "Frontier-difficulty, multidisciplinary questions contributed by domain experts across mathematics, natural sciences, humanities, and computer science.",
    format: "open-ended",
    chanceBaseline: 0.0,
    officialSource: "https://huggingface.co/datasets/cais/hle",
    huggingFaceDataset: {
      dataset: "cais/hle",
      config: "default",
      split: "test",
      gated: true,
    },
    license: "Gated research license (Center for AI Safety / Scale AI)",
    citation:
      "Phan et al. (2025). Humanity's Last Exam (CAIS & Scale AI).",
    gradingSummary:
      "Deterministic exact/normalized/symbolic-string matching for exact-match items and MCQ extraction for multiple-choice items, with explicit abstention tracking.",
    limitations: [
      "Gated dataset: requires an authorized Hugging Face token or local official JSONL import.",
      "Includes multimodal questions in the full release; text-only evaluations filter to text-only items and disclose the subset size.",
    ],
    contaminationNotes:
      "Contains an official canary string; never commit raw HLE items to public repositories or training logs.",
  },
  {
    slug: "triviaqa",
    name: "TriviaQA",
    shortName: "TriviaQA",
    weight: 0.1,
    description:
      "Closed-book general knowledge and factual recall questions authored by trivia enthusiasts, evaluated without external reading-comprehension context (rc.nocontext).",
    format: "short-answer",
    chanceBaseline: 0.0,
    officialSource: "https://huggingface.co/datasets/mandarjoshi/trivia_qa",
    huggingFaceDataset: {
      dataset: "mandarjoshi/trivia_qa",
      config: "rc.nocontext",
      split: "validation",
      gated: false,
    },
    license: "Apache-2.0",
    citation:
      "Joshi et al. (2017). TriviaQA: A Large Scale Distantly Supervised Challenge Dataset for Reading Comprehension.",
    gradingSummary:
      "Official TriviaQA text normalization (lowercasing, article removal, punctuation stripping, whitespace collapse) matched against the dataset's full normalized_aliases list.",
    limitations: [
      "Published in 2017; strong English-language and Western pop-culture tilt.",
      "Widely known benchmark that may appear in model pretraining data; weighted at 10% accordingly.",
    ],
    contaminationNotes:
      "Evaluated strictly closed-book (rc.nocontext) with no retrieval or web search.",
  },
  {
    slug: "gpqa-diamond",
    name: "GPQA Diamond",
    shortName: "GPQA",
    weight: 0.05,
    description:
      "Highest-quality 198-question subset of Graduate-Level Google-Proof Q&A across physics, chemistry, and molecular biology where PhD experts achieve high agreement and non-experts struggle even with web access.",
    format: "mcq",
    chanceBaseline: 0.25,
    officialSource: "https://huggingface.co/datasets/Idavidrein/gpqa",
    huggingFaceDataset: {
      dataset: "Idavidrein/gpqa",
      config: "gpqa_diamond",
      split: "train",
      gated: true,
    },
    license: "MIT (gated access to prevent web scraping contamination)",
    citation:
      "Rein et al. (2023). GPQA: A Graduate-Level Google-Proof Q&A Benchmark.",
    gradingSummary:
      "Deterministic 4-choice letter extraction (A–D) with deterministic per-item option shuffling seeded by item ID to prevent positional bias.",
    limitations: [
      "Small sample size (N=198) produces wider 95% confidence intervals (~±6–7 percentage points).",
      "Gated on Hugging Face to mitigate scraping contamination; requires HF_TOKEN or official JSONL import.",
    ],
    contaminationNotes:
      "Gated upstream specifically to block automated web crawlers; options are deterministically permuted per item ID.",
  },
] as const;

export const BENCHMARK_MAP: Record<BenchmarkSlug, BenchmarkDefinition> =
  Object.fromEntries(BENCHMARKS.map((b) => [b.slug, b])) as Record<
    BenchmarkSlug,
    BenchmarkDefinition
  >;

export const BENCHMARK_SLUGS: BenchmarkSlug[] = BENCHMARKS.map((b) => b.slug);

export const TOTAL_BENCHMARK_WEIGHT = BENCHMARKS.reduce(
  (sum, b) => sum + b.weight,
  0
);
