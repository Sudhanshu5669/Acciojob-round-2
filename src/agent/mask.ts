import { ADDRESS_WORDS, HOME_WORDS, NUMBER_WORDS, SAFE_WORDS } from "./safe-words.js";

export interface MaskContext {
  /** Values we already hold for this customer: name, phone, saved address. */
  known: string[];
  /** True when we have just asked for an address, landmark or pincode. */
  expectingAddress: boolean;
}

export interface Masked {
  /** Safe to send to the AI. Hidden parts look like [A1], [PIN1], [CITY1]. */
  text: string;
  /** Turns the AI's labels back into what the customer wrote. */
  reveal(labels: string[]): string | null;
  /** The label next to a word like "near" or "ke paas", which is certainly the landmark. */
  landmark: string | null;
}

const LANDMARK_BEFORE = /(?:\bnear(?: to)?|\bnearby|\blandmark(?: is| hai)?|\bopp(?:osite|\.)?(?: to)?|\bbehind|\bbeside|\bnext to|लैंडमार्क|லேண்ட்மார்க்|அடையாளம்)\s*[:\-]?\s*(\[A\d+\])/iu;
const LANDMARK_AFTER = /(\[A\d+\])\s*(?:ke |के )(?:paas|pass|pas|peeche|piche|pichhe|saamne|samne|bagal|nazdeek|पास|पीछे|सामने|बगल|नज़दीक|नजदीक|निकट)|(\[A\d+\])\s*(?:அருகில்|அருகே|பக்கத்தில்|எதிரில்|எதிரே|பின்னால்)/iu;

export const CITIES = [
  "Mumbai", "Pune", "Delhi", "New Delhi", "Lucknow", "Hyderabad", "Bengaluru", "Bangalore", "Chennai", "Coimbatore",
  "Patna", "Jaipur", "Kolkata", "Ahmedabad", "Noida", "Gurugram", "Gurgaon", "Navi Mumbai", "Thane", "Madurai",
  "मुंबई", "पुणे", "दिल्ली", "लखनऊ", "पटना", "जयपुर", "சென்னை", "கோயம்புத்தூர்", "மதுரை",
];

/** "B-17", "near ...", "my address is ...": signs of an address even without a pincode or street word. */
const ADDRESS_HINT = new RegExp(
  [
    String.raw`\b[a-z]{1,2}[-/]?\d{1,4}[a-z]?\b`,
    String.raw`\b(?:address|addr|pata|landmark|deliver (?:to|at)|rehta|rehte|rahta|rahte|near|nearby|opposite|opp|behind|beside|next to)\b`,
    String.raw`\bke (?:paas|pass|pas|peeche|piche|pichhe|saamne|samne|bagal|nazdeek)\b`,
    "पता|के (?:पास|पीछे|सामने|बगल|नज़दीक|नजदीक|निकट)",
    "முகவரி|அருகில்|அருகே|பக்கத்தில்|எதிரில்|எதிரே|பின்னால்",
  ].join("|"),
  "iu",
);

const DIGIT_ZEROS = [0x0966, 0x0be6]; // Devanagari and Tamil
const PLACEHOLDER = /^\[[A-Z]+\d*\]$/;
const EDGE_PUNCTUATION = /^[^\p{L}\p{M}\p{N}[]+|[^\p{L}\p{M}\p{N}\]]+$/gu;

interface Hidden {
  label: string;
  value: string;
  start: number;
  end: number;
}

/**
 * Hides personal data before a message goes to the AI.
 *
 * Phones, emails, names, saved details and long numbers are always hidden. If the message looks
 * like an address, we go further and hide every word that isn't on a list of ordinary words. The
 * AI then only says which hidden part is the street and which is the landmark.
 */
export function maskMessage(original: string, { known, expectingAddress }: MaskContext): Masked {
  const text = toAsciiDigits(original).replace(/\s+/g, " ").trim();
  const hidden: Hidden[] = [];
  const counters = new Map<string, number>();
  const hide = (kind: string, start: number, end: number) => {
    if (hidden.some((part) => start < part.end && end > part.start)) return;
    const n = (counters.get(kind) ?? 0) + 1;
    counters.set(kind, n);
    hidden.push({ label: `[${kind}${n}]`, value: text.slice(start, end), start, end });
  };
  const hideAll = (kind: string, pattern: RegExp, group = 0) => {
    for (const match of text.matchAll(pattern)) {
      const start = match.index + (group ? match[0].lastIndexOf(match[group]!) : 0);
      hide(kind, start, start + match[group]!.length);
    }
  };

  hideAll("EMAIL", /[^\s@]+@[^\s@]+/g);
  // Allow punctuation between any two digits, including phone numbers pasted from contacts.
  hideAll("PHONE", /\+?\p{Nd}(?:[\s./()\p{Pd}\p{Cf}]*\p{Nd}){9,}/gu);
  hideAll("ID", /\bDLV[A-Z0-9]{5,}\b/gi);
  hideAll("ID", /(?<!\d)\d(?:[\s-]?\d){7,}(?!\d)/g);
  hideAll("NAME", /(?:my name is|name is|mera naam|मेरा नाम|என் பெயர்)\s+([\p{L}\p{M}]+(?: (?!hai\b|है)[\p{L}\p{M}]+)?)/giu, 1);
  for (const value of known) {
    if (value.length >= 3) hideAll("KNOWN", new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(value)}(?![\\p{L}\\p{N}])`, "giu"));
  }
  // "Rs 1500" is an amount. A bare 5 to 7 digit number is a pincode, maybe a mistyped one.
  const isAmount = (start: number, end: number) =>
    /(?:₹|\brs\.?|\binr)\s?$/i.test(text.slice(0, start)) || /^\s?(?:rs\b|rupee|rupaye|₹|%)/i.test(text.slice(end));
  for (const match of text.matchAll(expectingAddress ? /(?<![\d/-])\d{3} ?\d{1,4}(?![\d/-])/g : /(?<![\d/-])(?:\d{3} \d{3}|\d{5,7})(?![\d/-])/g)) {
    if (!isAmount(match.index, match.index + match[0].length)) hide("PIN", match.index, match.index + match[0].length);
  }
  for (const city of CITIES) {
    hideAll("CITY", new RegExp(`(?<![\\p{L}\\p{M}])${escapeRegex(city)}(?![\\p{L}\\p{M}])`, "giu"));
  }

  const tokens = [...text.matchAll(/\S+/g)].map((match) => {
    const word = match[0].replace(EDGE_PUNCTUATION, "");
    return { raw: match[0], word: word.toLowerCase(), start: match.index + match[0].indexOf(word), length: word.length };
  });
  const looksLikeAddress =
    expectingAddress ||
    hidden.some(({ label }) => label.startsWith("[PIN")) ||
    tokens.some((token, i) => ADDRESS_WORDS.has(token.word) && isPartOfAddress(tokens, i)) ||
    ADDRESS_HINT.test(text);
  if (looksLikeAddress) hideUnknownWords(tokens, hidden, hide);

  hidden.sort((a, b) => a.start - b.start);
  let masked = "";
  let position = 0;
  for (const part of hidden) {
    masked += text.slice(position, part.start) + part.label;
    position = part.end;
  }
  masked += text.slice(position);
  const landmark = masked.match(LANDMARK_AFTER) ?? masked.match(LANDMARK_BEFORE);
  return { text: masked, reveal: (labels) => reveal(text, hidden, labels), landmark: landmark?.[1] ?? landmark?.[2] ?? null };
}

/** For logs, where no detail is needed at all. */
export function maskPhone(phone: string): string {
  return `${"•".repeat(Math.max(0, phone.length - 4))}${phone.slice(-4)}`;
}

interface Token {
  raw: string;
  word: string;
  start: number;
  length: number;
}

/** "house" is an ordinary word in "house number is missing" but part of the address in "House 14". */
function isPartOfAddress(tokens: Token[], i: number): boolean {
  let next = i + 1;
  while (NUMBER_WORDS.has(tokens[next]?.word ?? "") && !endsClause(tokens[next - 1]!)) next++;
  const after = endsClause(tokens[next - 1]!) ? undefined : tokens[next];
  const before = i > 0 && !endsClause(tokens[i - 1]!) ? tokens[i - 1] : undefined;
  if (after && /\d/.test(after.word)) return true;
  if (HOME_WORDS.has(tokens[i]!.word)) return false;
  if (before && (/\d/.test(before.word) || /^(?:main|first|second|third)$/.test(before.word))) return true;
  return [after, before].some((token) => token !== undefined && token.length > 0 && !SAFE_WORDS.has(token.word));
}

function hideUnknownWords(tokens: Token[], hidden: Hidden[], hide: (kind: string, start: number, end: number) => void): void {
  const alreadyHidden = (token: Token) =>
    hidden.some((part) => token.start < part.end && token.start + token.length > part.start);
  let run: Token[] = [];
  const flush = () => {
    if (run.length > 0) hide("A", run[0]!.start, run.at(-1)!.start + run.at(-1)!.length);
    run = [];
  };
  // Decide first, so hiding one word can't change how its neighbour is read.
  const isPrivate = tokens.map((token, i) => {
    if (token.length === 0 || alreadyHidden(token) || PLACEHOLDER.test(token.raw)) return false;
    if (ADDRESS_WORDS.has(token.word) || HOME_WORDS.has(token.word)) return isPartOfAddress(tokens, i);
    // The "no" in "House no 14", but not in "house no is missing".
    if (NUMBER_WORDS.has(token.word) && i > 0) {
      const home = tokens[i - 1]!.word;
      return /\d/.test(tokens[i + 1]?.word ?? "") && (ADDRESS_WORDS.has(home) || HOME_WORDS.has(home));
    }
    return !SAFE_WORDS.has(token.word.replace(/['’]/g, ""));
  });
  tokens.forEach((token, i) => {
    if (isPrivate[i]) run.push(token);
    else flush();
    if (endsClause(token)) flush();
  });
  flush();
}

const endsClause = (token: Token) => /[,;:.!?।\n]$/.test(token.raw) && !/^(?:h\.?no|no|st|rd|dr|opp)\.$/i.test(token.raw);

/** Joins the parts, keeping the customer's own words between neighbours ("House" no "14"). */
function reveal(text: string, hidden: Hidden[], labels: string[]): string | null {
  const parts = hidden.filter(({ label }) => labels.includes(label));
  if (parts.length === 0) return null;
  let result = parts[0]!.value;
  for (let i = 1; i < parts.length; i++) {
    const [previous, current] = [parts[i - 1]!, parts[i]!];
    const neighbours = hidden.indexOf(current) === hidden.indexOf(previous) + 1;
    const between = text.slice(previous.end, current.start);
    result += (neighbours && between.length <= 12 ? between : ", ") + current.value;
  }
  return result.replace(/\s+/g, " ").trim();
}

function toAsciiDigits(text: string): string {
  return text.replace(/[\u0966-\u096f\u0be6-\u0bef]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code - DIGIT_ZEROS.find((zero) => code >= zero && code < zero + 10)!);
  });
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
