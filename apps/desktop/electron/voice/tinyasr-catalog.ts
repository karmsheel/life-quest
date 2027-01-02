/**
 * Official Telegram TinyASR model catalog (Apache 2.0) + required runtime files.
 *
 * All model files are stored gzip-compressed in Hugging Face
 * (`TelegramMessenger/TinyASR`, `models/*.gz`) and decompressed on disk inside
 * `userData/voice-models/tinyasr/` — never inside a vault.
 */

export const TINYASR_DEFAULT_BASE_URL =
  "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models";

export const TINYASR_VAD_FILE = {
  id: "silero_vad",
  file: "silero_vad.onnx",
  gzFile: "silero_vad.onnx.gz",
  gzBytes: 1_936_861,
} as const;

export const TINYASR_PARA_FILE = {
  id: "tinypar",
  file: "tinypar.tpar",
  gzFile: "tinypar.tpar.gz",
  gzBytes: 714_848,
} as const;

export type TinyAsrLanguageOption = {
  code: string;
  label: string;
};

export type TinyAsrPackSpec = {
  id: string;
  file: string;
  gzFile: string;
  name: string;
  languages: readonly TinyAsrLanguageOption[];
  gzBytes: number;
  recommended?: boolean;
};

/**
 * Curated TinyASR language packs covering the most common desktop studio
 * languages, matching the upstream `TelegramMessenger/TinyASR` `models/` tree.
 */
export const TINYASR_PACKS: readonly TinyAsrPackSpec[] = [
  {
    id: "en-ru-uk",
    file: "en-ru-uk.tzf",
    gzFile: "en-ru-uk.tzf.gz",
    name: "English, Russian, Ukrainian",
    languages: [
      { code: "en", label: "English" },
      { code: "ru", label: "Russian" },
      { code: "uk", label: "Ukrainian" },
    ],
    gzBytes: 33_400_935,
    recommended: true,
  },
  {
    id: "en-es-it-pt",
    file: "en-es-it-pt.tzf",
    gzFile: "en-es-it-pt.tzf.gz",
    name: "English, Spanish, Italian, Portuguese",
    languages: [
      { code: "en", label: "English" },
      { code: "es", label: "Spanish" },
      { code: "it", label: "Italian" },
      { code: "pt", label: "Portuguese" },
    ],
    gzBytes: 32_201_841,
  },
  {
    id: "fr-de",
    file: "fr-de.tzf",
    gzFile: "fr-de.tzf.gz",
    name: "French, German",
    languages: [
      { code: "fr", label: "French" },
      { code: "de", label: "German" },
    ],
    gzBytes: 32_274_593,
  },
  {
    id: "nl-sv-no-da-is-af",
    file: "nl-sv-no-da-is-af.tzf",
    gzFile: "nl-sv-no-da-is-af.tzf.gz",
    name: "Dutch, Swedish, Norwegian, Danish, Icelandic, Afrikaans",
    languages: [
      { code: "nl", label: "Dutch" },
      { code: "sv", label: "Swedish" },
      { code: "no-Bokmål", label: "Norwegian (Bokmål)" },
      { code: "da", label: "Danish" },
      { code: "is", label: "Icelandic" },
      { code: "af", label: "Afrikaans" },
    ],
    gzBytes: 38_278_216,
  },
  {
    id: "pl-cs-sk",
    file: "pl-cs-sk.tzf",
    gzFile: "pl-cs-sk.tzf.gz",
    name: "Polish, Czech, Slovak",
    languages: [
      { code: "pl", label: "Polish" },
      { code: "cs", label: "Czech" },
      { code: "sk", label: "Slovak" },
    ],
    gzBytes: 31_813_790,
  },
  {
    id: "zh",
    file: "zh.tzf",
    gzFile: "zh.tzf.gz",
    name: "Chinese (Simplified, Traditional)",
    languages: [
      { code: "zh-Hans", label: "Chinese (Simplified)" },
      { code: "zh-Hant", label: "Chinese (Traditional)" },
    ],
    gzBytes: 37_248_441,
  },
  {
    id: "ja",
    file: "ja.tzf",
    gzFile: "ja.tzf.gz",
    name: "Japanese",
    languages: [{ code: "ja", label: "Japanese" }],
    gzBytes: 38_764_152,
  },
  {
    id: "ko",
    file: "ko.tzf",
    gzFile: "ko.tzf.gz",
    name: "Korean",
    languages: [{ code: "ko", label: "Korean" }],
    gzBytes: 37_771_646,
  },
  {
    id: "hi-mr-ur",
    file: "hi-mr-ur.tzf",
    gzFile: "hi-mr-ur.tzf.gz",
    name: "Hindi, Marathi, Urdu",
    languages: [
      { code: "hi", label: "Hindi" },
      { code: "mr", label: "Marathi" },
      { code: "ur", label: "Urdu" },
    ],
    gzBytes: 31_845_599,
  },
  {
    id: "ar",
    file: "ar.tzf",
    gzFile: "ar.tzf.gz",
    name: "Arabic",
    languages: [{ code: "ar", label: "Arabic" }],
    gzBytes: 31_288_207,
  },
  {
    id: "tr-az",
    file: "tr-az.tzf",
    gzFile: "tr-az.tzf.gz",
    name: "Turkish, Azerbaijani",
    languages: [
      { code: "tr", label: "Turkish" },
      { code: "az", label: "Azerbaijani" },
    ],
    gzBytes: 31_313_514,
  },
];

export function findTinyAsrPack(packId: string): TinyAsrPackSpec | null {
  return TINYASR_PACKS.find((pack) => pack.id === packId) ?? null;
}

export function resolveTinyAsrDownloadUrl(baseUrl: string, gzFile: string): string {
  const clean = baseUrl.replace(/\/+$/, "");
  return `${clean}/${gzFile}`;
}
