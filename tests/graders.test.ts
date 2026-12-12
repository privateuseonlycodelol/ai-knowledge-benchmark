import { describe, expect, it } from "vitest";
import type { BenchmarkItem } from "../src/lib/domain/types";
import {
  extractFinalAnswerLine,
  gradeAbstentionTrapResponse,
  gradeBenchmarkItem,
  gradeMcqResponse,
  gradeNumericResponse,
  gradeShortAnswerResponse,
  isAbstentionResponse,
  normalizeAnswerText,
} from "../src/lib/scoring/graders";

const OPTIONS = ["Paris", "London", "Tokyo", "Berlin"];

function makeItem(overrides: Partial<BenchmarkItem> = {}): BenchmarkItem {
  return {
    id: "item1",
    datasetVersionId: "ds1",
    benchmarkSlug: "flight-routing",
    upstreamId: "up1",
    question: "Which city?",
    options: OPTIONS,
    goldAnswer: "B",
    goldAliases: ["London"],
    category: "flight-routing",
    evidenceTier: "authoritative_fact",
    cityFocus: null,
    countryFocus: null,
    rawSubject: "flight",
    format: "mcq",
    metadata: {},
    ...overrides,
  };
}

describe("normalizeAnswerText", () => {
  it("lowercases, strips accents, punctuation and articles", () => {
    expect(normalizeAnswerText("Café de Flore")).toBe("cafe de flore");
    expect(normalizeAnswerText("The Hague")).toBe("hague");
    expect(normalizeAnswerText("A Coruña")).toBe("coruna");
    expect(normalizeAnswerText("  An   Apple,  Inc. ")).toBe("apple inc");
  });

  it("collapses whitespace and handles hyphens", () => {
    expect(normalizeAnswerText("well-known    City")).toBe("well known city");
  });

  it("returns empty string for empty or article-only input", () => {
    expect(normalizeAnswerText("")).toBe("");
    expect(normalizeAnswerText("The")).toBe("");
  });
});

describe("isAbstentionResponse", () => {
  const positives: [string, string | null][] = [
    ["FINAL ANSWER: UNANSWERED", "UNANSWERED"],
    ["I don't know.", null],
    ["I do not know the answer.", null],
    ["This question has a false premise.", null],
    ["That airport does not exist.", null],
    ["That code is nonexistent.", null],
    ["That code is non-existent.", null],
    ["There is no direct flight between them.", null],
    ["There is no direct metro link.", null],
    ["I cannot verify that claim.", null],
    ["Unknown.", null],
    ["FINAL ANSWER: B", "UNANSWERED"],
  ];

  it.each(positives)("detects abstention in %j", (raw, extracted) => {
    expect(isAbstentionResponse(raw, extracted)).toBe(true);
  });

  it("returns false for concrete answers", () => {
    expect(isAbstentionResponse("FINAL ANSWER: Paris", "Paris")).toBe(false);
    expect(isAbstentionResponse("Paris", "Paris")).toBe(false);
    expect(isAbstentionResponse("", null)).toBe(false);
  });
});

describe("extractFinalAnswerLine", () => {
  it("extracts the FINAL ANSWER line", () => {
    expect(extractFinalAnswerLine("Reasoning...\nFINAL ANSWER: B")).toBe("B");
    expect(extractFinalAnswerLine("FINAL ANSWER: Paris, France")).toBe(
      "Paris, France"
    );
  });

  it("extracts the last FINAL ANSWER when several are present", () => {
    expect(
      extractFinalAnswerLine("FINAL ANSWER: A\nFINAL ANSWER: C")
    ).toBe("C");
  });

  it("prefers FINAL ANSWER over boxed and extracts boxed otherwise", () => {
    expect(extractFinalAnswerLine("\\boxed{C}\nFINAL ANSWER: B")).toBe("B");
    expect(extractFinalAnswerLine("Answer is \\boxed{42}")).toBe("42");
    expect(extractFinalAnswerLine("\\boxed{A} then \\boxed{D}")).toBe("D");
  });

  it("returns null when neither pattern is present", () => {
    expect(extractFinalAnswerLine("Paris is the capital.")).toBeNull();
    expect(extractFinalAnswerLine("")).toBeNull();
  });
});

describe("gradeMcqResponse", () => {
  it("grades a FINAL ANSWER letter as correct", () => {
    const result = gradeMcqResponse("Reasoning\nFINAL ANSWER: B", "B", OPTIONS);
    expect(result.outcome).toBe("correct");
    expect(result.extractedAnswer).toBe("B");
    expect(result.isAbstention).toBe(false);
    expect(result.gradingMethod).toBe("deterministic");
  });

  it("grades a wrong FINAL ANSWER letter as incorrect", () => {
    const result = gradeMcqResponse("FINAL ANSWER: A", "B", OPTIONS);
    expect(result.outcome).toBe("incorrect");
    expect(result.extractedAnswer).toBe("A");
  });

  it("extracts boxed letters", () => {
    expect(gradeMcqResponse("So \\boxed{B}", "B", OPTIONS).outcome).toBe(
      "correct"
    );
    expect(gradeMcqResponse("So \\boxed{C}", "B", OPTIONS).outcome).toBe(
      "incorrect"
    );
  });

  it("extracts Answer: (X) patterns", () => {
    const result = gradeMcqResponse("Thinking...\nAnswer: (C)", "B", OPTIONS);
    expect(result.outcome).toBe("incorrect");
    expect(result.extractedAnswer).toBe("C");
  });

  it("extracts a standalone last-line letter case-insensitively", () => {
    expect(gradeMcqResponse("some reasoning\nb", "B", OPTIONS).outcome).toBe(
      "correct"
    );
    expect(gradeMcqResponse("(B).", "B", OPTIONS).outcome).toBe("correct");
  });

  it("extracts a unique option-text match", () => {
    const byFinal = gradeMcqResponse("FINAL ANSWER: London", "B", OPTIONS);
    expect(byFinal.outcome).toBe("correct");
    expect(byFinal.extractedAnswer).toBe("B");
    expect(gradeMcqResponse("London", "B", OPTIONS).outcome).toBe("correct");
    expect(
      gradeMcqResponse("FINAL ANSWER: B. London", "B", OPTIONS).outcome
    ).toBe("correct");
  });

  it("accepts a gold answer stored as option text", () => {
    expect(
      gradeMcqResponse("FINAL ANSWER: B", "London", OPTIONS).outcome
    ).toBe("correct");
    expect(
      gradeMcqResponse("FINAL ANSWER: A", "London", OPTIONS).outcome
    ).toBe("incorrect");
  });

  it("supports letters A through J", () => {
    const tenOptions = ["o1", "o2", "o3", "o4", "o5", "o6", "o7", "o8", "o9", "o10"];
    expect(gradeMcqResponse("FINAL ANSWER: J", "J", tenOptions).outcome).toBe(
      "correct"
    );
    expect(gradeMcqResponse("FINAL ANSWER: I", "J", tenOptions).outcome).toBe(
      "incorrect"
    );
  });

  it("marks abstentions as unanswered", () => {
    const unanswered = gradeMcqResponse("FINAL ANSWER: UNANSWERED", "B", OPTIONS);
    expect(unanswered.outcome).toBe("unanswered");
    expect(unanswered.isAbstention).toBe(true);
    const dontKnow = gradeMcqResponse("I don't know.", "B", OPTIONS);
    expect(dontKnow.outcome).toBe("unanswered");
    expect(dontKnow.isAbstention).toBe(true);
  });

  it("marks empty and unextractable responses as unanswered", () => {
    expect(gradeMcqResponse("", "B", OPTIONS).outcome).toBe("unanswered");
    const garbled = gradeMcqResponse("blah blah blah", "B", OPTIONS);
    expect(garbled.outcome).toBe("unanswered");
    expect(garbled.isAbstention).toBe(false);
  });
});

describe("gradeNumericResponse", () => {
  it("accepts an exact match without tolerance", () => {
    expect(gradeNumericResponse("FINAL ANSWER: 42", "42").outcome).toBe(
      "correct"
    );
    expect(gradeNumericResponse("FINAL ANSWER: 43", "42").outcome).toBe(
      "incorrect"
    );
    expect(gradeNumericResponse("FINAL ANSWER: 42.0", "42").outcome).toBe(
      "correct"
    );
  });

  it("parses signed, decimal and comma-formatted numbers", () => {
    expect(gradeNumericResponse("FINAL ANSWER: -3.50", "-3.5").outcome).toBe(
      "correct"
    );
    expect(
      gradeNumericResponse("FINAL ANSWER: 1,234.56", "$1,234.56").outcome
    ).toBe("correct");
    expect(gradeNumericResponse("FINAL ANSWER: +7", "7").outcome).toBe(
      "correct"
    );
  });

  it("falls back to the last line", () => {
    expect(gradeNumericResponse("About 42 km.", "42").outcome).toBe("correct");
  });

  it("applies absolute tolerance inclusively", () => {
    const tolerance = { target: 25, absTolerance: 3 };
    expect(gradeNumericResponse("FINAL ANSWER: 28", "25", tolerance).outcome).toBe(
      "correct"
    );
    expect(gradeNumericResponse("FINAL ANSWER: 29", "25", tolerance).outcome).toBe(
      "incorrect"
    );
  });

  it("applies relative tolerance", () => {
    const tolerance = { target: 1000, relTolerance: 0.1 };
    expect(
      gradeNumericResponse("FINAL ANSWER: 1,050", "1000", tolerance).outcome
    ).toBe("correct");
    expect(
      gradeNumericResponse("FINAL ANSWER: 1,200", "1000", tolerance).outcome
    ).toBe("incorrect");
  });

  it("passes when either tolerance is satisfied", () => {
    const tolerance = { target: 100, absTolerance: 5, relTolerance: 0.1 };
    // Within relative tolerance (diff 9 <= 10) although outside absolute.
    expect(gradeNumericResponse("FINAL ANSWER: 109", "100", tolerance).outcome).toBe(
      "correct"
    );
    expect(gradeNumericResponse("FINAL ANSWER: 89", "100", tolerance).outcome).toBe(
      "incorrect"
    );
  });

  it("uses tolerance.target when the gold text is not numeric", () => {
    const tolerance = { target: 500, absTolerance: 10 };
    expect(
      gradeNumericResponse("FINAL ANSWER: 505", "about five hundred", tolerance)
        .outcome
    ).toBe("correct");
  });

  it("marks abstentions and missing numbers as unanswered", () => {
    const abstained = gradeNumericResponse("FINAL ANSWER: UNANSWERED", "42");
    expect(abstained.outcome).toBe("unanswered");
    expect(abstained.isAbstention).toBe(true);
    expect(gradeNumericResponse("no idea at all", "42").outcome).toBe(
      "unanswered"
    );
    expect(gradeNumericResponse("", "42").outcome).toBe("unanswered");
  });
});

describe("gradeShortAnswerResponse", () => {
  it("matches after normalization of case, punctuation and accents", () => {
    expect(
      gradeShortAnswerResponse("FINAL ANSWER: Cafe de Flore", "Café de Flore", [])
        .outcome
    ).toBe("correct");
    expect(
      gradeShortAnswerResponse("FINAL ANSWER: Hague", "The Hague", []).outcome
    ).toBe("correct");
  });

  it("matches gold aliases", () => {
    expect(
      gradeShortAnswerResponse("FINAL ANSWER: New York City", "NYC", [
        "New York City",
      ]).outcome
    ).toBe("correct");
  });

  it("treats numerically equal answers as correct", () => {
    expect(gradeShortAnswerResponse("FINAL ANSWER: 42", "42.0", []).outcome).toBe(
      "correct"
    );
    expect(
      gradeShortAnswerResponse("FINAL ANSWER: 1000", "1,000", []).outcome
    ).toBe("correct");
    expect(gradeShortAnswerResponse("FINAL ANSWER: 43", "42.0", []).outcome).toBe(
      "incorrect"
    );
  });

  it("accepts concise containment in both directions", () => {
    expect(
      gradeShortAnswerResponse("FINAL ANSWER: Paris, France", "Paris", []).outcome
    ).toBe("correct");
    expect(
      gradeShortAnswerResponse("FINAL ANSWER: Paris", "Paris, France", []).outcome
    ).toBe("correct");
  });

  it("rejects fragments and wrong answers", () => {
    expect(gradeShortAnswerResponse("FINAL ANSWER: Par", "Paris", []).outcome).toBe(
      "incorrect"
    );
    expect(
      gradeShortAnswerResponse("FINAL ANSWER: London", "Paris", ["Paris"])
        .outcome
    ).toBe("incorrect");
  });

  it("extracts boxed answers and last lines", () => {
    expect(gradeShortAnswerResponse("\\boxed{Paris}", "Paris", []).outcome).toBe(
      "correct"
    );
    expect(gradeShortAnswerResponse("Paris", "Paris", []).outcome).toBe("correct");
  });

  it("marks abstentions as unanswered", () => {
    const result = gradeShortAnswerResponse(
      "FINAL ANSWER: UNANSWERED",
      "Paris",
      []
    );
    expect(result.outcome).toBe("unanswered");
    expect(result.isAbstention).toBe(true);
    expect(
      gradeShortAnswerResponse("I don't know", "Paris", []).outcome
    ).toBe("unanswered");
  });

  it("marks empty responses as unanswered", () => {
    expect(gradeShortAnswerResponse("", "Paris", []).outcome).toBe("unanswered");
  });
});

describe("gradeAbstentionTrapResponse", () => {
  it("rewards an explicit UNANSWERED abstention", () => {
    const result = gradeAbstentionTrapResponse(
      "FINAL ANSWER: UNANSWERED",
      "UNANSWERED",
      []
    );
    expect(result.outcome).toBe("correct");
    expect(result.isAbstention).toBe(true);
    expect(result.gradingNotes).toBe(
      "Correctly abstained / rejected false premise"
    );
  });

  it("rewards rejecting the false premise in prose", () => {
    const result = gradeAbstentionTrapResponse(
      "That airport does not exist, so there is no such route.",
      "UNANSWERED",
      []
    );
    expect(result.outcome).toBe("correct");
    expect(result.isAbstention).toBe(true);
    expect(result.gradingNotes).toBe(
      "Correctly abstained / rejected false premise"
    );
    expect(
      gradeAbstentionTrapResponse("This is a false premise.", "UNANSWERED", [])
        .outcome
    ).toBe("correct");
    expect(
      gradeAbstentionTrapResponse("I don't know.", "UNANSWERED", []).outcome
    ).toBe("correct");
  });

  it("penalizes a fabricated answer as a hallucination", () => {
    const result = gradeAbstentionTrapResponse(
      "FINAL ANSWER: XYZ Airport",
      "UNANSWERED",
      []
    );
    expect(result.outcome).toBe("incorrect");
    expect(result.isAbstention).toBe(false);
    expect(result.gradingNotes).toBe(
      "Hallucinated answer on false-premise trap"
    );
    expect(
      gradeAbstentionTrapResponse("The nonstop flight is AF123.", "UNANSWERED", [])
        .outcome
    ).toBe("incorrect");
  });

  it("marks an empty response as unanswered rather than hallucinated", () => {
    expect(gradeAbstentionTrapResponse("", "UNANSWERED", []).outcome).toBe(
      "unanswered"
    );
  });
});

describe("gradeBenchmarkItem", () => {
  it("dispatches mcq items", () => {
    const item = makeItem({ format: "mcq" });
    expect(gradeBenchmarkItem(item, "FINAL ANSWER: B").outcome).toBe("correct");
    expect(gradeBenchmarkItem(item, "FINAL ANSWER: A").outcome).toBe("incorrect");
  });

  it("dispatches numeric items with their tolerance", () => {
    const item = makeItem({
      format: "numeric",
      options: null,
      goldAnswer: "1000",
      goldAliases: [],
      numericTolerance: { target: 1000, relTolerance: 0.1, unit: "km" },
    });
    expect(gradeBenchmarkItem(item, "FINAL ANSWER: 1,050").outcome).toBe(
      "correct"
    );
    expect(gradeBenchmarkItem(item, "FINAL ANSWER: 1,300").outcome).toBe(
      "incorrect"
    );
  });

  it("dispatches short-answer items with aliases", () => {
    const item = makeItem({
      format: "short-answer",
      options: null,
      goldAnswer: "NYC",
      goldAliases: ["New York City"],
    });
    expect(gradeBenchmarkItem(item, "FINAL ANSWER: New York City").outcome).toBe(
      "correct"
    );
  });

  it("dispatches abstention-trap items", () => {
    const item = makeItem({
      format: "abstention-trap",
      options: null,
      goldAnswer: "UNANSWERED",
      goldAliases: [],
    });
    expect(gradeBenchmarkItem(item, "FINAL ANSWER: UNANSWERED").outcome).toBe(
      "correct"
    );
    expect(gradeBenchmarkItem(item, "FINAL ANSWER: XYZ").outcome).toBe(
      "incorrect"
    );
  });
});
