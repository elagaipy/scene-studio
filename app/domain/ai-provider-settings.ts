export type AIProvider = "openai" | "gemini";
export type AIPreset = "fast" | "balanced" | "detail";
export type AIQuality = "low" | "medium" | "high";

export const AI_PRESETS: readonly {
  id: AIPreset;
  label: string;
  quality: AIQuality;
}[] = [
  { id: "fast", label: "Fast previews", quality: "low" },
  { id: "balanced", label: "Balanced", quality: "medium" },
  { id: "detail", label: "More detail", quality: "high" },
];

// Only models verified against official image-editing documentation belong here.
// Account access still requires a connection check and a separate image test.
export const AI_PROVIDERS: readonly {
  id: AIProvider;
  label: string;
  models: readonly { id: string; label: string }[];
}[] = [
  {
    id: "openai",
    label: "OpenAI",
    models: [
      { id: "gpt-image-2.5-sunburst", label: "GPT Image 2.5 Sunburst" },
      { id: "gpt-image-2.5-flare", label: "GPT Image 2.5 Flare" },
      {
        id: "gpt-image-2.5-sunburst-2026-09-08",
        label: "Sunburst (2026-09-08)",
      },
      { id: "gpt-image-2.5-flare-2026-09-08", label: "Flare (2026-09-08)" },
    ],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    models: [
      { id: "gemini-nano-banana-2.1", label: "Nano Banana 2.1" },
      { id: "gemini-3.1-flash-image", label: "Gemini 3.1 Flash Image" },
      { id: "gemini-3-pro-image", label: "Gemini 3 Pro Image" },
    ],
  },
];

export function isAIProvider(value: unknown): value is AIProvider {
  return AI_PROVIDERS.some((provider) => provider.id === value);
}
export function isAIPreset(value: unknown): value is AIPreset {
  return AI_PRESETS.some((preset) => preset.id === value);
}
export function isAllowedAIModel(
  provider: AIProvider,
  model: unknown,
): model is string {
  return (
    AI_PROVIDERS.find((entry) => entry.id === provider)?.models.some(
      (entry) => entry.id === model,
    ) === true
  );
}
export function qualityForPreset(preset: AIPreset): AIQuality {
  return AI_PRESETS.find((entry) => entry.id === preset)!.quality;
}

export type AISettingsSummary = {
  version: number;
  provider: AIProvider;
  model: string;
  preset: AIPreset;
  configured: boolean;
  source: "environment" | "stored";
  updatedAt: string | null;
  providers: {
    id: AIProvider;
    label: string;
    models: readonly { id: string; label: string }[];
    keyConfigured: boolean;
    keySource: "stored" | "environment" | "none";
  }[];
};

export type SaveAISettings = {
  expectedVersion: number;
  provider: AIProvider;
  model: string;
  preset: AIPreset;
  keyAction: "keep" | "replace" | "remove";
  apiKey?: string;
};
