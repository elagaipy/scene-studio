export type PlanKey = "trial" | "starter" | "growth" | "scale";

export interface Plan {
  key: PlanKey;
  name: string;
  monthlyCents: number;
  includedImages: number;
  extraImageCents: number;
  description: string;
}

// Draft prices: validate OpenAI costs and margin before configuring Partner plans.
export const PLAN_LIST: readonly Plan[] = [
  {
    key: "trial",
    name: "Trial",
    monthlyCents: 0,
    includedImages: 10,
    extraImageCents: 0,
    description: "Try 10 table styling previews",
  },
  {
    key: "starter",
    name: "Starter",
    monthlyCents: 1900,
    includedImages: 100,
    extraImageCents: 20,
    description: "For stores starting visual shopping",
  },
  {
    key: "growth",
    name: "Growth",
    monthlyCents: 4900,
    includedImages: 400,
    extraImageCents: 15,
    description: "For growing catalogs and traffic",
  },
  {
    key: "scale",
    name: "Scale",
    monthlyCents: 14900,
    includedImages: 1500,
    extraImageCents: 10,
    description: "For busy stores with larger catalogs",
  },
];

export const PLANS = Object.fromEntries(
  PLAN_LIST.map((plan) => [plan.key, plan]),
) as Record<PlanKey, Plan>;
export function getPlan(key: string): Plan {
  return PLANS[key as PlanKey] ?? PLANS.trial;
}
export function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}
