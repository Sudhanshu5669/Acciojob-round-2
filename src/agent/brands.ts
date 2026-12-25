import type { Language } from "./understand.js";

export interface BrandConfig {
  /** friendly uses the customer's first name; formal doesn't. */
  tone: "friendly" | "formal";
  /** What the agent may offer. Anything not allowed goes to the desk. */
  allow: { prepaid: boolean; returns: boolean };
  /** Languages the brand supports. Customers writing in another get the first one. */
  languages: Language[];
}

const DEFAULT: BrandConfig = {
  tone: "friendly",
  allow: { prepaid: true, returns: true },
  languages: ["en", "hi", "hinglish", "ta"],
};

/** Only what differs from the default. */
const OVERRIDES: Record<string, Partial<BrandConfig>> = {
  "Lenskart Lite": { tone: "formal" },
  "Bombay Shaving Co": { tone: "formal" },
};

export const brandConfig = (brand: string): BrandConfig => ({ ...DEFAULT, ...OVERRIDES[brand] });
