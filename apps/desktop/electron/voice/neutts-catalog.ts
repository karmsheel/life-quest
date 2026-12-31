/**
 * NeuTTS Mini 1 model catalog (Phase 2 local text-to-speech).
 *
 * Model weights live in the gated Hugging Face repository
 * `neuphonic/neutts-mini-1` at a pinned revision. Voice encodings are the 20
 * non-deprecated stock `.mtv` files from `neuphonic/neutts` (`voices.json` is
 * bundled in `resources/neutts/` for attribution).
 */

export const NEUTTS_HF_ORIGIN = "https://huggingface.co";
export const NEUTTS_HF_REPO = "neuphonic/neutts-mini-1";
export const NEUTTS_HF_REVISION = "0d00c58515ae2063ef41a9781a64005a0bab6ed0";
export const NEUTTS_SAMPLE_RATE = 24_000;

/** Pinned `resolve/<revision>` base where `SHA256SUMS` and the GGUF files live. */
export const NEUTTS_MODEL_BASE_URL = `${NEUTTS_HF_ORIGIN}/${NEUTTS_HF_REPO}/resolve/${NEUTTS_HF_REVISION}`;

/** Public stock `.mtv` voice files (not gated; fetched from GitHub raw). */
export const NEUTTS_STOCK_VOICE_BASE_URL =
  "https://raw.githubusercontent.com/neuphonic/neutts/main/neutts/voices";

export const NEUTTS_PROGRESS_ID = "neutts-mini-1";

export type NeuTtsModelFileSpec = {
  file: string;
  /** Approximate download size shown in the UI; SHA256SUMS is authoritative. */
  bytes: number;
  required: boolean;
  purpose: "backbone" | "decoder" | "encoder";
};

export const NEUTTS_MODEL_FILES: readonly NeuTtsModelFileSpec[] = [
  {
    file: "neutts-backbone-q8_0.gguf",
    bytes: 44_000_000,
    required: true,
    purpose: "backbone",
  },
  {
    file: "neutts-decoder-q8_0.gguf",
    bytes: 32_000_000,
    required: true,
    purpose: "decoder",
  },
  {
    file: "neutts-voice-encoder-q8_0.gguf",
    bytes: 50_000_000,
    required: false,
    purpose: "encoder",
  },
];

export const NEUTTS_BACKBONE_FILE = "neutts-backbone-q8_0.gguf";
export const NEUTTS_DECODER_FILE = "neutts-decoder-q8_0.gguf";
export const NEUTTS_ENCODER_FILE = "neutts-voice-encoder-q8_0.gguf";

export type NeuTtsStockVoiceSpec = {
  id: string;
  label: string;
  /** Language the voice was recorded in (ISO code used by NeuTTS). */
  language: string;
  transcript: string;
  file: string;
};

/**
 * The 20 shipped, non-deprecated voices matching `resources/neutts/voices.json`
 * (the `replaced_by` legacy entries are intentionally omitted).
 */
export const NEUTTS_STOCK_VOICES: readonly NeuTtsStockVoiceSpec[] = [
  {
    id: "arthur",
    label: "Arthur",
    language: "en",
    transcript: "People look, but no one ever finds it.",
    file: "arthur.mtv",
  },
  {
    id: "nora",
    label: "Nora",
    language: "en",
    transcript:
      "The cell is the basic unit of all living things, and all organisms are",
    file: "nora.mtv",
  },
  {
    id: "jonas",
    label: "Jonas",
    language: "de",
    transcript: "jeden, vom König bis zum einfachen Bürger.",
    file: "jonas.mtv",
  },
  {
    id: "lena",
    label: "Lena",
    language: "de",
    transcript: "Partikeln – Neutronen und Protonen.",
    file: "lena.mtv",
  },
  {
    id: "javier",
    label: "Javier",
    language: "es",
    transcript: "Calificó de «habladuría política y boberías»",
    file: "javier.mtv",
  },
  {
    id: "valeria",
    label: "Valeria",
    language: "es",
    transcript: "cella, que quiere decir cuarto pequeño.",
    file: "valeria.mtv",
  },
  {
    id: "camille",
    label: "Camille",
    language: "fr",
    transcript: "Il peut être tiré en fil fin, qui peut être tordu",
    file: "camille.mtv",
  },
  {
    id: "louis",
    label: "Louis",
    language: "fr",
    transcript: "très vivante des penchants spirituels de Muhammad.",
    file: "louis.mtv",
  },
  {
    id: "elise",
    label: "Elise",
    language: "fr",
    transcript: "permet également de mieux comprendre l'évolution des plumes",
    file: "elise.mtv",
  },
  {
    id: "giulia",
    label: "Giulia",
    language: "it",
    transcript: "Il termine acaro è usato formalmente dagli entomologi",
    file: "giulia.mtv",
  },
  {
    id: "luca",
    label: "Luca",
    language: "it",
    transcript: "Non appena usciti dalla corrente, tornare a nuoto non risulterà",
    file: "luca.mtv",
  },
  {
    id: "haruka",
    label: "Haruka",
    language: "ja",
    transcript: "この共鳴では、磁場と電波の作用で",
    file: "haruka.mtv",
  },
  {
    id: "ren",
    label: "Ren",
    language: "ja",
    transcript: "そのため、単にラベルとして表記が追加されがちです",
    file: "ren.mtv",
  },
  {
    id: "minji",
    label: "Minji",
    language: "ko",
    transcript: "잠수함은 물밑에서 움직이도록 설계된 배이며,",
    file: "minji.mtv",
  },
  {
    id: "junho",
    label: "Junho",
    language: "ko",
    transcript: "이십 세기의 연구에 따르면 숨겨지거나 나타나는 두 가지 유전적",
    file: "junho.mtv",
  },
  {
    id: "rafael",
    label: "Rafael",
    language: "pt",
    transcript: "quilômetros de espessura no lado visível",
    file: "rafael.mtv",
  },
  {
    id: "sofia",
    label: "Sofia",
    language: "pt",
    transcript: "Os fótons são ainda menores do que as partículas",
    file: "sofia.mtv",
  },
  {
    id: "wei",
    label: "Wei",
    language: "zh",
    transcript: "原子如此微小,以至于这句话末尾的句号处可以",
    file: "wei.mtv",
  },
  {
    id: "lin",
    label: "Lin",
    language: "zh",
    transcript: "征服菲律宾时的战争开支是由菲律宾人民自己",
    file: "lin.mtv",
  },
  {
    id: "jun",
    label: "Jun",
    language: "zh",
    transcript: "这些夫妇可能会为他们的孩子制定收养计划。",
    file: "jun.mtv",
  },
];

export const NEUTTS_LANGUAGES: readonly { code: string; label: string }[] = [
  { code: "en", label: "English" },
  { code: "en-GB", label: "English (UK)" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "es", label: "Spanish" },
  { code: "pt", label: "Portuguese" },
  { code: "it", label: "Italian" },
  { code: "ko", label: "Korean" },
  { code: "zh", label: "Chinese" },
  { code: "ja", label: "Japanese" },
];

export function findNeuTtsStockVoice(id: string): NeuTtsStockVoiceSpec | null {
  return NEUTTS_STOCK_VOICES.find((voice) => voice.id === id) ?? null;
}

export function resolveNeuTtsStockVoiceUrl(baseUrl: string, file: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${file}`;
}

export function resolveNeuTtsModelUrl(baseUrl: string, file: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${file}`;
}
