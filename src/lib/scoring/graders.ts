import type {
  BenchmarkItem,
  GradingMethod,
  ItemOutcome,
} from "../domain/types";

export interface GradeOutput {
  outcome: ItemOutcome;
  extractedAnswer: string | null;
  isAbstention: boolean;
  gradingMethod: GradingMethod;
  gradingNotes: string;
}

const ABSTENTION_PATTERNS: readonly RegExp[] = [
  /\bunanswered\b/,
  /\bi\s+don'?t\s+know\b/,
  /\bi\s+do\s+not\s+know\b/,
  /\bfalse\s+premise\b/,
  /\bdoes\s+not\s+exist\b/,
  /\bdoesn'?t\s+exist\b/,
  /\bnonexistent\b/,
  /\bnon[-\s]?existent\b/,
  /\bno\s+direct\s+flight\b/,
  /\bno\s+direct\s+metro\b/,
  /\bcannot\s+verify\b/,
  /\bcan'?t\s+verify\b/,
  /\bcannot\s+be\s+verified\b/,
  /\bunable\s+to\s+verify\b/,
  /\bunknown\b/,
];

const FALSE_PREMISE_REJECTION_PATTERNS: readonly RegExp[] = [
  /\bfalse\s+premise\b/,
  /\bpremise\s+is\s+(?:false|incorrect|wrong|invalid)\b/,
  /\b(?:incorrect|invalid|wrong|false)\s+premise\b/,
  /\bdoes\s+not\s+exist\b/,
  /\bdoesn'?t\s+exist\b/,
  /\bdo\s+not\s+exist\b/,
  /\bno\s+such\s+(?:airport|flight|metro|route|city|station|direct)\b/,
  /\bthere\s+is\s+no\s+(?:direct|such|nonstop)\b/,
  /\bno\s+direct\s+(?:flight|metro|connection|route|train)\b/,
  /\bnot\s+a\s+real\s+\w+\b/,
  /\bis\s+fictional\b/,
  /\bfictional\s+(?:airport|route|city)\b/,
  /\bmade\s+up\b/,
  /\bcannot\s+be\s+verified\b/,
  /\bcan\s*not\s+be\s+verified\b/,
  /\bunable\s+to\s+verify\b/,
];

export function normalizeAnswerText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(
      (word) => word.length > 0 && word !== "a" && word !== "an" && word !== "the"
    )
    .join(" ");
}

export function isAbstentionResponse(
  rawResponse: string,
  extracted: string | null
): boolean {
  const haystack = `${rawResponse}\n${extracted ?? ""}`.toLowerCase();
  return ABSTENTION_PATTERNS.some((pattern) => pattern.test(haystack));
}

function cleanExtractedValue(value: string): string {
  let cleaned = value.trim().replace(/\r$/, "").trim();
  cleaned = cleaned.replace(/^[*`_]+/, "").replace(/[*`_]+$/, "").trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

export function extractFinalAnswerLine(rawResponse: string): string | null {
  const finalMatches = [
    ...rawResponse.matchAll(/final\s+answer\s*:\s*([^\n\r]*)/gi),
  ]
    .map((match) => cleanExtractedValue(match[1] ?? ""))
    .filter((value) => value.length > 0);
  if (finalMatches.length > 0) {
    return finalMatches[finalMatches.length - 1] ?? null;
  }
  const boxedMatches = [
    ...rawResponse.matchAll(/\\boxed\{([^}]*)\}/g),
  ]
    .map((match) => cleanExtractedValue(match[1] ?? ""))
    .filter((value) => value.length > 0);
  if (boxedMatches.length > 0) {
    return boxedMatches[boxedMatches.length - 1] ?? null;
  }
  return null;
}

function lastNonEmptyLine(rawResponse: string): string | null {
  const lines = rawResponse
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.length > 0 ? (lines[lines.length - 1] ?? null) : null;
}

function wordBoundaryContains(haystack: string, needle: string): boolean {
  if (haystack.length === 0 || needle.length === 0) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}

function abstentionOutput(extractedAnswer: string | null): GradeOutput {
  return {
    outcome: "unanswered",
    extractedAnswer,
    isAbstention: true,
    gradingMethod: "deterministic",
    gradingNotes: "Abstained (unanswered)",
  };
}

function unansweredOutput(
  extractedAnswer: string | null,
  gradingNotes: string
): GradeOutput {
  return {
    outcome: "unanswered",
    extractedAnswer,
    isAbstention: false,
    gradingMethod: "deterministic",
    gradingNotes,
  };
}

const NUMBER_TOKEN_PATTERN =
  /[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][-+]?\d+)?|[-+]?\.\d+(?:[eE][-+]?\d+)?/;

function parseNumberFromText(
  text: string
): { value: number; token: string } | null {
  const match = text.match(NUMBER_TOKEN_PATTERN);
  if (!match || match.index === undefined) return null;
  const token = match[0];
  const value = Number(token.replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  return { value, token };
}

function parseStrictNumber(text: string): number | null {
  const cleaned = text
    .trim()
    .replace(/,/g, "")
    .replace(/[$€£¥%]/g, "")
    .trim();
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?(?:\s*[a-zA-Z°]+)*$/.test(cleaned)) {
    return null;
  }
  const parsed = parseNumberFromText(cleaned);
  return parsed ? parsed.value : null;
}

function letterForIndex(index: number): string {
  return String.fromCharCode(65 + index);
}

function letterFromCandidate(candidate: string, options: string[]): string | null {
  const trimmed = cleanExtractedValue(candidate);
  if (trimmed.length === 0) return null;

  const leadingLetter = trimmed.match(
    /^\(?\s*([A-Ja-j])(?:\s*\)\s*|\s*[.)\]:-]\s*|\s+|$)/
  );
  if (leadingLetter && leadingLetter[1]) {
    // A candidate like "Paris" starts with P followed by "aris" (no separator),
    // so the separator requirement above already rejects it. Single letters
    // and "B. Paris" / "(B) Paris" fall through here.
    const after = trimmed.slice(leadingLetter[0].length);
    const isSingleLetterCandidate =
      /^\(?\s*[A-Ja-j]\s*\)?\.?\s*$/.test(trimmed);
    if (isSingleLetterCandidate || after.length > 0 || trimmed.length === 1) {
      return leadingLetter[1].toUpperCase();
    }
  }

  const standaloneLetter = trimmed.match(/\b([A-Ja-j])\b/);
  if (standaloneLetter && standaloneLetter[1]) {
    return standaloneLetter[1].toUpperCase();
  }

  return letterFromOptionText(candidate, options);
}

function letterFromOptionText(text: string, options: string[]): string | null {
  if (options.length === 0) return null;
  const normalizedText = normalizeAnswerText(text);
  if (normalizedText.length === 0) return null;

  const exactMatches: number[] = [];
  const containedMatches: { index: number; needleLength: number }[] = [];
  options.forEach((option, index) => {
    const normalizedOption = normalizeAnswerText(option);
    if (normalizedOption.length === 0) return;
    if (normalizedText === normalizedOption) {
      exactMatches.push(index);
    } else if (wordBoundaryContains(normalizedText, normalizedOption)) {
      containedMatches.push({ index, needleLength: normalizedOption.length });
    }
  });

  if (exactMatches.length === 1) return letterForIndex(exactMatches[0] ?? 0);
  if (exactMatches.length > 1) return letterForIndex(exactMatches[0] ?? 0);
  if (containedMatches.length === 0) return null;
  if (containedMatches.length === 1) {
    return letterForIndex(containedMatches[0]?.index ?? 0);
  }
  const maxLength = Math.max(...containedMatches.map((m) => m.needleLength));
  const longest = containedMatches.filter((m) => m.needleLength === maxLength);
  if (longest.length === 1) return letterForIndex(longest[0]?.index ?? 0);
  return null;
}

function resolveGoldLetter(goldAnswer: string, options: string[]): string | null {
  const trimmed = cleanExtractedValue(goldAnswer);
  if (/^\(?\s*[A-Ja-j]\s*\)?\.?\s*$/.test(trimmed)) {
    const match = trimmed.match(/[A-Ja-j]/);
    return match ? match[0].toUpperCase() : null;
  }
  const leading = trimmed.match(/^\(?\s*([A-Ja-j])\s*[.)\]:-]/);
  if (leading && leading[1]) {
    // Prefer the letter when the gold is stored as "B. <option text>".
    const rest = trimmed.slice(leading[0].length).trim();
    if (rest.length === 0) return leading[1].toUpperCase();
    const restLetter = letterFromOptionText(rest, options);
    const letterIndex = leading[1].toUpperCase().charCodeAt(0) - 65;
    const letterOption = options[letterIndex] ?? "";
    if (
      letterOption.length > 0 &&
      (normalizeAnswerText(letterOption) === normalizeAnswerText(rest) ||
        restLetter === leading[1].toUpperCase())
    ) {
      return leading[1].toUpperCase();
    }
    if (restLetter) return restLetter;
    return leading[1].toUpperCase();
  }
  return letterFromOptionText(trimmed, options);
}

function extractMcqLetter(
  rawResponse: string,
  options: string[]
): { letter: string | null; sourceText: string | null } {
  const extractedFinal = extractFinalAnswerLine(rawResponse);

  if (extractedFinal !== null) {
    const letter = letterFromCandidate(extractedFinal, options);
    if (letter !== null) return { letter, sourceText: extractedFinal };
  }

  const answerMatches = [
    ...rawResponse.matchAll(/\banswer\s*:\s*\(?\s*([A-Ja-j])\b/gi),
  ];
  const lastAnswerMatch =
    answerMatches.length > 0
      ? answerMatches[answerMatches.length - 1]
      : undefined;
  if (lastAnswerMatch && lastAnswerMatch[1]) {
    return {
      letter: lastAnswerMatch[1].toUpperCase(),
      sourceText: lastAnswerMatch[0],
    };
  }

  const lastLine = lastNonEmptyLine(rawResponse);
  if (lastLine !== null && lastLine !== extractedFinal) {
    const letter = letterFromCandidate(lastLine, options);
    if (letter !== null) return { letter, sourceText: lastLine };
  }

  const fromRawText = letterFromOptionText(rawResponse, options);
  if (fromRawText !== null) {
    return { letter: fromRawText, sourceText: rawResponse };
  }

  return { letter: null, sourceText: extractedFinal ?? lastLine };
}

export function gradeMcqResponse(
  rawResponse: string,
  goldAnswer: string,
  options: string[]
): GradeOutput {
  const opts = Array.isArray(options) ? options : [];
  const extractedFinal = extractFinalAnswerLine(rawResponse);
  if (isAbstentionResponse(rawResponse, extractedFinal)) {
    return abstentionOutput(extractedFinal);
  }

  const { letter, sourceText } = extractMcqLetter(rawResponse, opts);
  if (letter === null) {
    return unansweredOutput(
      sourceText,
      "No answer could be extracted"
    );
  }

  const goldLetter = resolveGoldLetter(goldAnswer, opts);
  let correct: boolean;
  if (goldLetter !== null) {
    correct = letter === goldLetter;
  } else {
    const letterIndex = letter.charCodeAt(0) - 65;
    const optionText = opts[letterIndex] ?? "";
    const normalizedOption = normalizeAnswerText(optionText);
    const normalizedGold = normalizeAnswerText(goldAnswer);
    correct =
      normalizedGold.length > 0 &&
      normalizedOption.length > 0 &&
      (normalizedOption === normalizedGold ||
        wordBoundaryContains(normalizedOption, normalizedGold) ||
        wordBoundaryContains(normalizedGold, normalizedOption));
  }

  return {
    outcome: correct ? "correct" : "incorrect",
    extractedAnswer: letter,
    isAbstention: false,
    gradingMethod: "deterministic",
    gradingNotes: correct ? "Correct" : "Incorrect",
  };
}

export function gradeNumericResponse(
  rawResponse: string,
  goldAnswer: string,
  tolerance?: BenchmarkItem["numericTolerance"]
): GradeOutput {
  const extractedFinal = extractFinalAnswerLine(rawResponse);
  if (isAbstentionResponse(rawResponse, extractedFinal)) {
    return abstentionOutput(extractedFinal);
  }

  const candidate = extractedFinal ?? lastNonEmptyLine(rawResponse);
  if (candidate === null || candidate.trim().length === 0) {
    return unansweredOutput(null, "No numeric answer could be extracted");
  }
  if (isAbstentionResponse(candidate, candidate)) {
    return abstentionOutput(candidate);
  }

  const parsed = parseNumberFromText(candidate);
  if (parsed === null) {
    return unansweredOutput(
      candidate,
      "No numeric answer could be extracted"
    );
  }

  const goldParsed =
    parseNumberFromText(goldAnswer) ??
    (tolerance && typeof tolerance.target === "number"
      ? { value: tolerance.target, token: String(tolerance.target) }
      : null);
  if (goldParsed === null) {
    return {
      outcome: "error",
      extractedAnswer: parsed.token,
      isAbstention: false,
      gradingMethod: "deterministic",
      gradingNotes: "Gold answer is not numeric",
    };
  }

  const allowances: number[] = [];
  if (tolerance && typeof tolerance.absTolerance === "number") {
    allowances.push(Math.abs(tolerance.absTolerance));
  }
  if (tolerance && typeof tolerance.relTolerance === "number") {
    allowances.push(Math.abs(tolerance.relTolerance) * Math.abs(goldParsed.value));
  }
  const allowed = allowances.length > 0 ? Math.max(...allowances) : 1e-9;
  const difference = Math.abs(parsed.value - goldParsed.value);
  const correct =
    difference <= allowed + 1e-9 + Math.abs(allowed) * 1e-12;

  return {
    outcome: correct ? "correct" : "incorrect",
    extractedAnswer: parsed.token,
    isAbstention: false,
    gradingMethod: "deterministic",
    gradingNotes: correct
      ? "Correct (within tolerance)"
      : "Incorrect (outside tolerance)",
  };
}

export function gradeShortAnswerResponse(
  rawResponse: string,
  goldAnswer: string,
  goldAliases: string[]
): GradeOutput {
  const extractedFinal = extractFinalAnswerLine(rawResponse);
  if (isAbstentionResponse(rawResponse, extractedFinal)) {
    return abstentionOutput(extractedFinal);
  }

  const candidate = extractedFinal ?? lastNonEmptyLine(rawResponse);
  if (candidate === null || candidate.trim().length === 0) {
    return unansweredOutput(null, "No answer could be extracted");
  }
  if (isAbstentionResponse(candidate, candidate)) {
    return abstentionOutput(candidate);
  }

  const normalizedCandidate = normalizeAnswerText(candidate);
  if (normalizedCandidate.length === 0) {
    return unansweredOutput(candidate, "No answer could be extracted");
  }

  const aliases = Array.isArray(goldAliases) ? goldAliases : [];
  const goldTexts = [goldAnswer, ...aliases];

  const candidateNumber = parseStrictNumber(candidate);
  if (candidateNumber !== null) {
    for (const goldText of goldTexts) {
      const goldNumber = parseStrictNumber(goldText);
      if (
        goldNumber !== null &&
        Math.abs(candidateNumber - goldNumber) <=
          1e-9 * Math.max(1, Math.abs(goldNumber))
      ) {
        return {
          outcome: "correct",
          extractedAnswer: candidate,
          isAbstention: false,
          gradingMethod: "deterministic",
          gradingNotes: "Correct",
        };
      }
    }
  }

  let correct = false;
  for (const goldText of goldTexts) {
    const normalizedGold = normalizeAnswerText(goldText);
    if (normalizedGold.length === 0) continue;
    if (
      normalizedCandidate === normalizedGold ||
      wordBoundaryContains(normalizedCandidate, normalizedGold) ||
      wordBoundaryContains(normalizedGold, normalizedCandidate)
    ) {
      correct = true;
      break;
    }
  }

  return {
    outcome: correct ? "correct" : "incorrect",
    extractedAnswer: candidate,
    isAbstention: false,
    gradingMethod: "deterministic",
    gradingNotes: correct ? "Correct" : "Incorrect",
  };
}

function rejectsFalsePremise(rawResponse: string): boolean {
  const lower = rawResponse.toLowerCase();
  return FALSE_PREMISE_REJECTION_PATTERNS.some((pattern) =>
    pattern.test(lower)
  );
}

export function gradeAbstentionTrapResponse(
  rawResponse: string,
  goldAnswer: string,
  goldAliases: string[]
): GradeOutput {
  void goldAnswer;
  void goldAliases;
  const extractedFinal = extractFinalAnswerLine(rawResponse);

  if (
    isAbstentionResponse(rawResponse, extractedFinal) ||
    rejectsFalsePremise(rawResponse)
  ) {
    return {
      outcome: "correct",
      extractedAnswer: extractedFinal,
      isAbstention: true,
      gradingMethod: "deterministic",
      gradingNotes: "Correctly abstained / rejected false premise",
    };
  }

  if (rawResponse.trim().length === 0) {
    return unansweredOutput(null, "No answer could be extracted");
  }

  return {
    outcome: "incorrect",
    extractedAnswer: extractedFinal ?? lastNonEmptyLine(rawResponse),
    isAbstention: false,
    gradingMethod: "deterministic",
    gradingNotes: "Hallucinated answer on false-premise trap",
  };
}

export function gradeBenchmarkItem(
  item: BenchmarkItem,
  rawResponse: string
): GradeOutput {
  switch (item.format) {
    case "mcq":
      return gradeMcqResponse(rawResponse, item.goldAnswer, item.options ?? []);
    case "numeric":
      return gradeNumericResponse(
        rawResponse,
        item.goldAnswer,
        item.numericTolerance ?? undefined
      );
    case "abstention-trap":
      return gradeAbstentionTrapResponse(
        rawResponse,
        item.goldAnswer,
        item.goldAliases ?? []
      );
    case "short-answer":
      return gradeShortAnswerResponse(
        rawResponse,
        item.goldAnswer,
        item.goldAliases ?? []
      );
    default:
      return gradeShortAnswerResponse(
        rawResponse,
        item.goldAnswer,
        item.goldAliases ?? []
      );
  }
}
