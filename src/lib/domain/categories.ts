import type { CategoryDefinition, EvaluationCategory } from "./types";

export const EVALUATION_CATEGORIES: readonly CategoryDefinition[] = [
  {
    id: "science-and-technology",
    label: "Science and technology",
    shortLabel: "Sci & Tech",
    description: "Physics, chemistry, engineering, astronomy, earth sciences, and applied technology.",
  },
  {
    id: "mathematics",
    label: "Mathematics",
    shortLabel: "Math",
    description: "Pure and applied mathematics, logic, probability, and statistics.",
  },
  {
    id: "history",
    label: "History",
    shortLabel: "History",
    description: "Ancient, medieval, and modern world history, historical figures, and events.",
  },
  {
    id: "geography",
    label: "Geography",
    shortLabel: "Geography",
    description: "Physical and political geography, capitals, borders, and demographics.",
  },
  {
    id: "politics-and-government",
    label: "Politics and government",
    shortLabel: "Politics",
    description: "Constitutional law, political institutions, public policy, and international relations.",
  },
  {
    id: "economics-and-finance",
    label: "Economics and finance",
    shortLabel: "Economics",
    description: "Microeconomics, macroeconomics, markets, corporate finance, and business.",
  },
  {
    id: "arts-and-literature",
    label: "Arts and literature",
    shortLabel: "Arts & Lit",
    description: "Visual arts, music, architecture, classical and modern literature.",
  },
  {
    id: "philosophy",
    label: "Philosophy",
    shortLabel: "Philosophy",
    description: "Ethics, epistemology, metaphysics, logic, and history of philosophy.",
  },
  {
    id: "religion-and-mythology",
    label: "Religion and mythology",
    shortLabel: "Religion",
    description: "World religions, theology, sacred texts, and classical mythology.",
  },
  {
    id: "medicine-and-biology",
    label: "Medicine and biology",
    shortLabel: "Med & Bio",
    description: "Human medicine, clinical health, molecular biology, genetics, and ecology.",
  },
  {
    id: "computer-science",
    label: "Computer science",
    shortLabel: "CS",
    description: "Algorithms, systems, AI/ML, networking, cryptography, and software engineering.",
  },
  {
    id: "sports",
    label: "Sports",
    shortLabel: "Sports",
    description: "International athletics, records, championships, rules, and sports history.",
  },
  {
    id: "entertainment-and-popular-culture",
    label: "Entertainment and popular culture",
    shortLabel: "Pop Culture",
    description: "Film, television, popular music, gaming, and cultural phenomena.",
  },
  {
    id: "current-affairs",
    label: "Current affairs",
    shortLabel: "Current Affairs",
    description: "Recent global events, contemporary science, policy, and modern public figures.",
  },
  {
    id: "general-trivia",
    label: "General trivia",
    shortLabel: "General Trivia",
    description: "Broad cross-disciplinary factual recall and miscellaneous world knowledge.",
  },
] as const;

export const CATEGORY_MAP: Record<EvaluationCategory, CategoryDefinition> =
  Object.fromEntries(
    EVALUATION_CATEGORIES.map((c) => [c.id, c])
  ) as Record<EvaluationCategory, CategoryDefinition>;

/**
 * Deterministic mapping from raw upstream benchmark subject/topic labels
 * into the platform's standardized 15-category taxonomy.
 */
export function mapSubjectToCategory(
  rawSubject: string | null | undefined,
  fallback: EvaluationCategory = "general-trivia"
): EvaluationCategory {
  if (!rawSubject) return fallback;
  const s = rawSubject.trim().toLowerCase();

  if (
    s.includes("computer") ||
    s.includes("software") ||
    s.includes("algorithm") ||
    s.includes("machine learning") ||
    s === "cs"
  ) {
    return "computer-science";
  }
  if (
    s.includes("math") ||
    s.includes("algebra") ||
    s.includes("calculus") ||
    s.includes("geometry") ||
    s.includes("statistic") ||
    s.includes("number theory")
  ) {
    return "mathematics";
  }
  if (
    s.includes("biology") ||
    s.includes("medicine") ||
    s.includes("medical") ||
    s.includes("health") ||
    s.includes("anatomy") ||
    s.includes("clinical") ||
    s.includes("neuroscience") ||
    s.includes("genetics") ||
    s.includes("psychology")
  ) {
    return "medicine-and-biology";
  }
  if (
    s.includes("physics") ||
    s.includes("chemistry") ||
    s.includes("engineering") ||
    s.includes("science") ||
    s.includes("technology") ||
    s.includes("astronomy") ||
    s.includes("geology")
  ) {
    return "science-and-technology";
  }
  if (s.includes("history") || s.includes("archaeology")) {
    return "history";
  }
  if (s.includes("geography") || s.includes("geopolit")) {
    return "geography";
  }
  if (
    s.includes("politic") ||
    s.includes("government") ||
    s.includes("law") ||
    s.includes("legal") ||
    s.includes("civics")
  ) {
    return "politics-and-government";
  }
  if (
    s.includes("econom") ||
    s.includes("finance") ||
    s.includes("business") ||
    s.includes("accounting") ||
    s.includes("market")
  ) {
    return "economics-and-finance";
  }
  if (
    s.includes("art") ||
    s.includes("literature") ||
    s.includes("music") ||
    s.includes("poetry") ||
    s.includes("architecture") ||
    s.includes("humanities")
  ) {
    return "arts-and-literature";
  }
  if (s.includes("philosoph") || s.includes("ethics") || s.includes("logic")) {
    return "philosophy";
  }
  if (
    s.includes("religion") ||
    s.includes("mytholog") ||
    s.includes("theolog")
  ) {
    return "religion-and-mythology";
  }
  if (s.includes("sport") || s.includes("olympic") || s.includes("athlet")) {
    return "sports";
  }
  if (
    s.includes("entertainment") ||
    s.includes("pop culture") ||
    s.includes("tv") ||
    s.includes("television") ||
    s.includes("film") ||
    s.includes("movie") ||
    s.includes("video game") ||
    s.includes("gaming")
  ) {
    return "entertainment-and-popular-culture";
  }
  if (s.includes("current") || s.includes("news") || s.includes("recent")) {
    return "current-affairs";
  }
  if (s.includes("trivia") || s.includes("other") || s.includes("general")) {
    return "general-trivia";
  }

  return fallback;
}
