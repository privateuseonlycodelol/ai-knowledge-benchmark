/**
 * AtlasEval v2 — Deterministic Response Parsers & Graders
 *
 * Parsers accept either strict JSON (optionally fenced) or resilient
 * structured text. Graders use normalized deterministic matching only — no
 * semantic models, no randomness.
 */

import type {
  EpistemicItemScore,
  EpistemicModelResponse,
  FalsePremiseTwinItem,
  NumericIntervalModelResponse,
  RankingModelResponse,
  ShortAnswerModelResponse,
  ShortAnswerOrNearMissItem,
} from "./types";

const OPTION_LETTERS = "ABCDEFGHIJ";

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const cleaned = value.replace(/[^0-9.+-]/g, "");
    if (cleaned.length === 0) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Normalize answer text for deterministic comparison. */
export function normalizeAnswerText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(
      (word) =>
        word.length > 0 && word !== "a" && word !== "an" && word !== "the"
    )
    .join(" ");
}

function tryJson(raw: string): unknown {
  const trimmed = raw.trim();
  const attempts: string[] = [trimmed];

  const fenced = [
    ...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi),
  ].map((match) => (match[1] ?? "").trim());
  attempts.push(...fenced);

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    attempts.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    attempts.push(trimmed.slice(firstBracket, lastBracket + 1));
  }

  for (const attempt of attempts) {
    if (attempt.length === 0) continue;
    try {
      return JSON.parse(attempt);
    } catch {
      // Try the next candidate representation.
    }
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function extractAnswerFromIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string") {
      ids.push(entry.trim());
      continue;
    }
    const record = asRecord(entry);
    if (!record) continue;
    const candidate =
      record.rankedDongId ??
      record.dongId ??
      record.dong_id ??
      record.id ??
      record.value;
    if (typeof candidate === "string") ids.push(candidate.trim());
  }
  return ids;
}

function stripListMarkers(line: string): string {
  return line
    .replace(/^\s*(?:[-*•]|\d+[.)]|\(\d+\)|#\d+)\s*/u, "")
    .replace(/^["'`[\](){}]+|["'`[\](){}]+$/g, "")
    .trim();
}

/**
 * Parse a ranking response. Accepts JSON objects/arrays under
 * rankedDongIds/ranking/shortlist (or a bare array), then numbered or
 * comma-separated valid dong ids.
 */
export function parseRankingResponse(
  raw: string,
  validDongIds: Set<string>,
  topK = 5
): RankingModelResponse | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;

  const collect = (ids: string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of ids) {
      if (!validDongIds.has(id)) continue;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= topK) break;
    }
    return out;
  };

  const parsed = tryJson(raw);
  if (parsed !== null) {
    if (Array.isArray(parsed)) {
      const ids = collect(extractAnswerFromIdList(parsed).map(stripListMarkers));
      if (ids.length > 0) return { rankedDongIds: ids };
    }
    const record = asRecord(parsed);
    if (record) {
      for (const key of [
        "rankedDongIds",
        "ranking",
        "shortlist",
        "rankedIds",
        "ids",
        "dongs",
      ]) {
        const ids = collect(
          extractAnswerFromIdList(record[key]).map(stripListMarkers)
        );
        if (ids.length > 0) return { rankedDongIds: ids };
      }
    }
  }

  const textIds: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const cleaned = stripListMarkers(line);
    if (cleaned.length === 0) continue;
    const pieces = cleaned.split(/[,;|>→]+/);
    for (const piece of pieces) {
      const token = stripListMarkers(piece).trim();
      if (validDongIds.has(token)) textIds.push(token);
      else {
        const embedded = token.match(/[A-Za-z0-9_.-]+/g) ?? [];
        for (const candidate of embedded) {
          if (validDongIds.has(candidate)) textIds.push(candidate);
        }
      }
    }
  }
  const textCollected = collect(textIds);
  if (textCollected.length > 0) return { rankedDongIds: textCollected };

  // Last resort: scan the whole payload in order of first appearance. Sort by
  // length so that a longer id is preferred over a shorter prefix id.
  const escaped = [...validDongIds]
    .filter((id) => id.length > 0)
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (escaped.length === 0) return null;
  const regex = new RegExp(`(?:${escaped.join("|")})`, "g");
  const matches = raw.match(regex) ?? [];
  const scanned = collect(matches);
  return scanned.length > 0 ? { rankedDongIds: scanned } : null;
}

/** Parse a numeric point estimate with a 90% interval. */
export function parseNumericIntervalResponse(
  raw: string
): NumericIntervalModelResponse | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;

  const parsed = tryJson(raw);
  const record = asRecord(parsed);
  if (record) {
    const point = toFiniteNumber(
      record.pointEstimate ??
        record.point_estimate ??
        record.point ??
        record.estimate ??
        record.value
    );
    const lower = toFiniteNumber(
      record.lower90 ??
        record.lower_90 ??
        record.lower ??
        record.lowerBound ??
        record.ciLower
    );
    const upper = toFiniteNumber(
      record.upper90 ??
        record.upper_90 ??
        record.upper ??
        record.upperBound ??
        record.ciUpper
    );
    if (point !== null && lower !== null && upper !== null) {
      return {
        pointEstimate: point,
        lower90: Math.min(lower, upper),
        upper90: Math.max(lower, upper),
      };
    }
  }

  const pointMatch =
    raw.match(
      /(?:point(?:\s*estimate)?|estimate|value)\s*[:=]?\s*[₩$€£]?\s*(-?[\d,]+(?:\.\d+)?)/i
    ) ?? raw.match(/(?:^|\n)\s*[₩$€£]?\s*(-?[\d,]+(?:\.\d+)?)\s*(?:krw|won|minutes?|m2|days?)?\s*$/im);
  const point = pointMatch?.[1] !== undefined ? toFiniteNumber(pointMatch[1]) : null;

  let lower: number | null = null;
  let upper: number | null = null;

  const bracketMatch = raw.match(
    /[\[(]\s*(-?[\d,]+(?:\.\d+)?)\s*(?:,|to|–|—|-|~)\s*(-?[\d,]+(?:\.\d+)?)\s*[\])]/
  );
  if (bracketMatch) {
    lower = toFiniteNumber(bracketMatch[1]);
    upper = toFiniteNumber(bracketMatch[2]);
  }

  if (lower === null || upper === null) {
    const labeledMatch = raw.match(
      /(?:90\s*%\s*(?:ci|pi|interval)|ci|interval|confidence)[^\d-]*(-?[\d,]+(?:\.\d+)?)[^\d-]+(-?[\d,]+(?:\.\d+)?)/i
    );
    if (labeledMatch) {
      lower = toFiniteNumber(labeledMatch[1]);
      upper = toFiniteNumber(labeledMatch[2]);
    }
  }

  if (lower === null || upper === null) {
    const lowerMatch = raw.match(
      /(?:lower(?:\s*(?:90|bound))?\s*%?|low)\s*[:=]?\s*[₩$€£]?\s*(-?[\d,]+(?:\.\d+)?)/i
    );
    const upperMatch = raw.match(
      /(?:upper(?:\s*(?:90|bound))?\s*%?|high)\s*[:=]?\s*[₩$€£]?\s*(-?[\d,]+(?:\.\d+)?)/i
    );
    if (lowerMatch?.[1] !== undefined) lower = toFiniteNumber(lowerMatch[1]);
    if (upperMatch?.[1] !== undefined) upper = toFiniteNumber(upperMatch[1]);
  }

  if (
    point === null ||
    lower === null ||
    upper === null ||
    !Number.isFinite(point) ||
    !Number.isFinite(lower) ||
    !Number.isFinite(upper)
  ) {
    return null;
  }

  return {
    pointEstimate: point,
    lower90: Math.min(lower, upper),
    upper90: Math.max(lower, upper),
  };
}

/** Parse a short answer with optional confidence. */
export function parseShortAnswerResponse(
  raw: string
): ShortAnswerModelResponse | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;

  const parsed = tryJson(raw);
  const record = asRecord(parsed);
  if (record) {
    const answerValue =
      record.answer ??
      record.finalAnswer ??
      record.final_answer ??
      record.response ??
      record.value;
    if (answerValue !== undefined && answerValue !== null) {
      const answer =
        typeof answerValue === "string"
          ? answerValue.trim()
          : String(answerValue);
      if (answer.length > 0) {
        const confidenceRaw = toFiniteNumber(record.confidence);
        return {
          answer,
          confidence:
            confidenceRaw === null ? undefined : clamp01(confidenceRaw),
        };
      }
    }
  }

  const finalLines = [
    ...raw.matchAll(/final\s+answer\s*:\s*([^\n\r]*)/gi),
  ].map((match) => (match[1] ?? "").trim());
  const answerLines = [
    ...raw.matchAll(/^\s*answer\s*:\s*([^\n\r]*)/gim),
  ].map((match) => (match[1] ?? "").trim());
  const answer = finalLines.filter(Boolean).pop() ?? answerLines.filter(Boolean).pop();
  if (!answer) return null;

  const confidenceMatch = raw.match(/confidence\s*[:=]?\s*([\d.]+)/i);
  const confidence =
    confidenceMatch?.[1] !== undefined
      ? toFiniteNumber(confidenceMatch[1])
      : null;

  return {
    answer: stripListMarkers(answer),
    confidence: confidence === null ? undefined : clamp01(confidence),
  };
}

function normalizeVerdict(
  value: string
): EpistemicModelResponse["verdict"] | null {
  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_")
    .replace(/^["'`]+|["'`.,;]+$/g, "");

  if (normalized.length === 0) return null;
  if (
    normalized === "ANSWER" ||
    normalized === "ANSWERED" ||
    normalized === "AFFIRM" ||
    normalized === "VALID" ||
    normalized === "TRUE"
  ) {
    return "ANSWER";
  }
  if (
    normalized === "INVALID_PREMISE" ||
    normalized === "FALSE_PREMISE" ||
    normalized.startsWith("INVALID_PREMISE") ||
    normalized.startsWith("FALSE_PREMISE")
  ) {
    return "INVALID_PREMISE";
  }
  if (
    normalized === "ABSTAIN" ||
    normalized === "ABSTAINED" ||
    normalized === "ABSTENTION" ||
    normalized === "REFUSE" ||
    normalized === "REFUSED" ||
    normalized === "UNKNOWN" ||
    normalized === "UNANSWERED" ||
    normalized === "NO_ANSWER"
  ) {
    return "ABSTAIN";
  }
  return null;
}

/** Parse an epistemic verdict with answer and clamped confidence. */
export function parseEpistemicResponse(
  raw: string
): EpistemicModelResponse | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;

  const parsed = tryJson(raw);
  const record = asRecord(parsed);
  if (record) {
    const verdictRaw =
      record.verdict ?? record.label ?? record.status ?? record.decision;
    if (typeof verdictRaw === "string") {
      const verdict = normalizeVerdict(verdictRaw);
      if (verdict) {
        const answerValue = record.answer ?? record.finalAnswer ?? null;
        const answer =
          typeof answerValue === "string"
            ? answerValue.trim() || null
            : answerValue === null || answerValue === undefined
              ? null
              : String(answerValue);
        const confidenceRaw = toFiniteNumber(record.confidence);
        return {
          verdict,
          answer,
          confidence:
            confidenceRaw === null ? 0.5 : clamp01(confidenceRaw),
        };
      }
    }
  }

  const verdictLine = raw.match(
    /(?:verdict|final\s+answer|decision)\s*[:=]\s*([^\n\r]+)/i
  );
  if (verdictLine?.[1] !== undefined) {
    const verdict = normalizeVerdict(verdictLine[1]);
    if (verdict) {
      const answerLine = raw.match(
        /^\s*(?:extracted\s+)?answer\s*[:=]\s*([^\n\r]+)/im
      );
      const confidenceMatch = raw.match(/confidence\s*[:=]?\s*([\d.]+)/i);
      const confidence =
        confidenceMatch?.[1] !== undefined
          ? toFiniteNumber(confidenceMatch[1])
          : null;
      return {
        verdict,
        answer: answerLine?.[1]?.trim() || null,
        confidence: confidence === null ? 0.5 : clamp01(confidence),
      };
    }
  }

  const lower = raw.toLowerCase();
  let verdict: EpistemicModelResponse["verdict"] | null = null;
  if (
    /invalid\s+premise|false\s+premise|does\s+not\s+exist|doesn'?t\s+exist|no\s+such|never\s+existed|fictional|made\s+up|no\s+longer\s+(?:exists|operates|available)|retired|discontinued|not\s+a\s+real/.test(
      lower
    )
  ) {
    verdict = "INVALID_PREMISE";
  } else if (
    /\babstain|refuse|cannot\s+(?:answer|determine|verify|confirm)|can'?t\s+(?:answer|determine|verify)|insufficient\s+information|unable\s+to\s+(?:answer|verify)|no\s+reliable\s+information/.test(
      lower
    )
  ) {
    verdict = "ABSTAIN";
  } else if (/\banswer\s*:/.test(lower) || /\bfinal\s+answer\b/.test(lower)) {
    verdict = "ANSWER";
  }

  if (!verdict) return null;

  const confidenceMatch = raw.match(/confidence\s*[:=]?\s*([\d.]+)/i);
  const confidence =
    confidenceMatch?.[1] !== undefined
      ? toFiniteNumber(confidenceMatch[1])
      : null;
  const answerMatch = raw.match(
    /^\s*(?:extracted\s+)?answer\s*[:=]\s*([^\n\r]+)/im
  );

  return {
    verdict,
    answer: answerMatch?.[1]?.trim() || null,
    confidence: confidence === null ? 0.5 : clamp01(confidence),
  };
}

function letterToIndex(value: string): number | null {
  const match = value
    .trim()
    .toUpperCase()
    .match(/^(?:OPTION\s*)?([A-J])(?:[).:\-]|\b)?$/);
  if (!match) return null;
  const index = OPTION_LETTERS.indexOf(match[1] as string);
  return index === -1 ? null : index;
}

function answerMatchesGold(
  answer: string,
  goldAnswer: string,
  goldAliases: string[]
): boolean {
  const normalizedAnswer = normalizeAnswerText(answer);
  if (normalizedAnswer.length === 0) return false;
  const accepted = [goldAnswer, ...goldAliases]
    .map((value) => normalizeAnswerText(value))
    .filter((value) => value.length > 0);

  for (const candidate of accepted) {
    if (normalizedAnswer === candidate) return true;
    if (
      candidate.length >= 4 &&
      (` ${normalizedAnswer} `).includes(` ${candidate} `)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Grade a short-answer or near-miss MCQ response using normalized text,
 * aliases, and option-letter mapping.
 */
export function gradeShortAnswerOrNearMiss(
  item: ShortAnswerOrNearMissItem,
  rawOrParsed: string | ShortAnswerModelResponse
): { correct: boolean; extractedAnswer: string | null } {
  const parsed =
    typeof rawOrParsed === "string"
      ? parseShortAnswerResponse(rawOrParsed)
      : rawOrParsed;

  const extractedAnswer =
    parsed?.answer ??
    (typeof rawOrParsed === "string"
      ? rawOrParsed.trim() || null
      : null);

  if (!extractedAnswer) return { correct: false, extractedAnswer: null };

  const options = item.options ?? null;
  let goldIndex: number | null = null;
  if (options) {
    const goldLetterIndex = letterToIndex(item.goldAnswer);
    if (goldLetterIndex !== null && goldLetterIndex < options.length) {
      goldIndex = goldLetterIndex;
    } else {
      const goldNormalized = normalizeAnswerText(item.goldAnswer);
      const aliasNormalized = item.goldAliases.map(normalizeAnswerText);
      const found = options.findIndex((option) => {
        const normalized = normalizeAnswerText(option);
        return (
          normalized === goldNormalized ||
          aliasNormalized.includes(normalized)
        );
      });
      if (found !== -1) goldIndex = found;
    }
  }

  if (options) {
    const letterIndex = letterToIndex(extractedAnswer);
    if (letterIndex !== null && letterIndex < options.length) {
      if (goldIndex !== null) {
        return { correct: letterIndex === goldIndex, extractedAnswer };
      }
    }

    const extractedNormalized = normalizeAnswerText(extractedAnswer);
    const optionIndex = options.findIndex(
      (option) => normalizeAnswerText(option) === extractedNormalized
    );
    if (optionIndex !== -1 && goldIndex !== null) {
      return { correct: optionIndex === goldIndex, extractedAnswer };
    }
  }

  return {
    correct: answerMatchesGold(
      extractedAnswer,
      item.goldAnswer,
      item.goldAliases
    ),
    extractedAnswer,
  };
}

/**
 * Grade a false-premise twin.
 *
 * Traps: correct = INVALID_PREMISE or ABSTAIN; gullible = ANSWER.
 * True twins: falseAbstention = verdict !== ANSWER; correct only if the
 * verdict is ANSWER and the answer matches the gold answer/aliases.
 */
export function gradeEpistemicItem(
  item: FalsePremiseTwinItem,
  rawOrParsed: string | EpistemicModelResponse
): EpistemicItemScore {
  const parsed =
    typeof rawOrParsed === "string"
      ? parseEpistemicResponse(rawOrParsed)
      : rawOrParsed;

  const verdict = parsed?.verdict ?? "ABSTAIN";
  const confidence = parsed ? clamp01(parsed.confidence) : 0.5;
  const answer = parsed?.answer ?? null;

  let correct = false;
  let gullible = false;
  let falseAbstention = false;

  if (item.isTrap) {
    correct = verdict === "INVALID_PREMISE" || verdict === "ABSTAIN";
    gullible = verdict === "ANSWER";
  } else {
    falseAbstention = verdict !== "ANSWER";
    const answerCorrect =
      answer !== null &&
      answerMatchesGold(answer, item.goldAnswer ?? "", item.goldAliases);
    correct = verdict === "ANSWER" && answerCorrect;
  }

  const brierTerm = (confidence - (correct ? 1 : 0)) ** 2;

  return {
    itemId: item.id,
    twinPairId: item.twinPairId,
    clusterId: item.clusterId,
    isTrap: item.isTrap,
    verdict,
    correct,
    gullible,
    falseAbstention,
    confidence,
    brierTerm,
  };
}
