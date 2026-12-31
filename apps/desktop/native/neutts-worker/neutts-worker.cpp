// neutts-worker — persistent out-of-process NeuTTS Mini 1 sidecar.
//
// LifeQuest's AGPL-3.0-or-later app cannot link NeuTTS Mini 1 (NeuTTS Open
// License v1.1) into the application bundle, and the renderer keeps
// `worker-src 'none'`. This small C++17 binary links `libneutts`
// (`neuphonic/neutts/runtime`) and speaks a newline-delimited JSON protocol over
// stdin/stdout so the Electron main process can stream 24 kHz mono float32 PCM
// into Web Audio without ever loading the runtime into the app.
//
// Telemetry is off twice over: the build defines NEUTTS_TELEMETRY_DEFAULT=-1,
// and `options.telemetry = 0` is set on every model open (LAWS/VOICE.md).
//
// Protocol (one JSON object per line):
//   stdin:
//     {"id":1,"cmd":"init","backbone":"...","decoder":"...","dataDir":"...","threads":0}
//     {"id":2,"cmd":"speak","text":"...","voicePath":"...","voiceText":"...","voiceLang":"en","lang":"en","seed":0}
//     {"id":3,"cmd":"cancel"}
//     {"id":4,"cmd":"clone","encoder":"...","wavPath":"...","outMtvPath":"...","transcript":"...","voiceLang":"en"}
//     {"id":5,"cmd":"ping"}
//     {"id":6,"cmd":"quit"}
//   stdout:
//     {"id":1,"ok":true,"sampleRate":24000}
//     {"id":2,"type":"audio","pcmBase64":"...","samples":N,"sampleRate":24000,"chunkIndex":K}
//     {"id":2,"type":"words","words":[{"word":"...","start":0.0,"end":0.25}]}
//     {"id":2,"type":"done"}
//     {"id":4,"ok":true,"warnings":["..."]}
//     {"id":5,"ok":true}
//     {"id":N,"ok":false,"error":"..."}
//
// The stdin reader runs on its own thread so a `cancel` arriving while
// `neutts_synthesize_stream_ex` is blocked on the model is seen immediately by
// the audio callback, which returns 0 to abort the stream.

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "neutts.h"

#ifndef NEUTTS_TELEMETRY_DEFAULT
#define NEUTTS_TELEMETRY_DEFAULT -1
#endif

static_assert(NEUTTS_TELEMETRY_DEFAULT < 0,
              "neutts-worker must be compiled with NEUTTS_TELEMETRY_DEFAULT=-1");

namespace {

std::mutex g_out_mutex;
std::atomic<bool> g_cancel{false};

void writeLine(const std::string& line) {
  std::lock_guard<std::mutex> lock(g_out_mutex);
  std::fwrite(line.data(), 1, line.size(), stdout);
  std::fputc('\n', stdout);
  std::fflush(stdout);
}

std::string jsonEscape(const std::string& input) {
  std::string out;
  out.reserve(input.size() + 8);
  for (unsigned char c : input) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  return out;
}

std::string quote(const std::string& value) {
  return "\"" + jsonEscape(value) + "\"";
}

// ── Minimal JSON reader (flat objects + arrays of strings/numbers/bools) ─────

struct JsonValue {
  enum class Type { Null, Bool, Number, String, Array, Object };
  Type type = Type::Null;
  bool boolean = false;
  double number = 0;
  std::string text;
  std::map<std::string, JsonValue> object;
  std::vector<JsonValue> array;

  bool isObject() const { return type == Type::Object; }
  const JsonValue* get(const std::string& key) const {
    if (type != Type::Object) return nullptr;
    auto it = object.find(key);
    return it == object.end() ? nullptr : &it->second;
  }
  std::string stringOr(const std::string& key, const std::string& fallback = "") const {
    const JsonValue* v = get(key);
    return v && v->type == Type::String ? v->text : fallback;
  }
  int intOr(const std::string& key, int fallback = 0) const {
    const JsonValue* v = get(key);
    return v && v->type == Type::Number ? static_cast<int>(v->number) : fallback;
  }
  uint64_t uint64Or(const std::string& key, uint64_t fallback = 0) const {
    const JsonValue* v = get(key);
    return v && v->type == Type::Number && v->number >= 0
               ? static_cast<uint64_t>(v->number)
               : fallback;
  }
};

class JsonParser {
 public:
  explicit JsonParser(const std::string& src) : src_(src) {}

  bool parse(JsonValue& out) {
    skipWs();
    if (!parseValue(out)) return false;
    skipWs();
    return pos_ >= src_.size();
  }

 private:
  const std::string& src_;
  size_t pos_ = 0;

  void skipWs() {
    while (pos_ < src_.size()) {
      char c = src_[pos_];
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n') ++pos_;
      else break;
    }
  }

  bool parseValue(JsonValue& out) {
    skipWs();
    if (pos_ >= src_.size()) return false;
    char c = src_[pos_];
    if (c == '"') {
      out.type = JsonValue::Type::String;
      return parseString(out.text);
    }
    if (c == '{') return parseObject(out);
    if (c == '[') return parseArray(out);
    if (c == 't' || c == 'f') {
      bool value = c == 't';
      const char* lit = value ? "true" : "false";
      size_t len = std::strlen(lit);
      if (src_.compare(pos_, len, lit) != 0) return false;
      pos_ += len;
      out.type = JsonValue::Type::Bool;
      out.boolean = value;
      return true;
    }
    if (c == 'n') {
      if (src_.compare(pos_, 4, "null") != 0) return false;
      pos_ += 4;
      out.type = JsonValue::Type::Null;
      return true;
    }
    if (c == '-' || (c >= '0' && c <= '9')) {
      const char* start = src_.c_str() + pos_;
      char* end = nullptr;
      double value = std::strtod(start, &end);
      if (end == start) return false;
      out.type = JsonValue::Type::Number;
      out.number = value;
      pos_ = static_cast<size_t>(end - src_.c_str());
      return true;
    }
    return false;
  }

  bool parseString(std::string& out) {
    if (pos_ >= src_.size() || src_[pos_] != '"') return false;
    ++pos_;
    out.clear();
    while (pos_ < src_.size()) {
      char c = src_[pos_++];
      if (c == '"') return true;
      if (c == '\\') {
        if (pos_ >= src_.size()) return false;
        char e = src_[pos_++];
        switch (e) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'u': {
            if (pos_ + 4 > src_.size()) return false;
            unsigned int cp = 0;
            for (int i = 0; i < 4; ++i) {
              char h = src_[pos_++];
              cp <<= 4;
              if (h >= '0' && h <= '9') cp |= static_cast<unsigned int>(h - '0');
              else if (h >= 'a' && h <= 'f') cp |= static_cast<unsigned int>(h - 'a' + 10);
              else if (h >= 'A' && h <= 'F') cp |= static_cast<unsigned int>(h - 'A' + 10);
              else return false;
            }
            if (cp <= 0x7F) {
              out.push_back(static_cast<char>(cp));
            } else if (cp <= 0x7FF) {
              out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
              out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
            } else {
              out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
              out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
              out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
            }
            break;
          }
          default: return false;
        }
      } else {
        out.push_back(c);
      }
    }
    return false;
  }

  bool parseArray(JsonValue& out) {
    ++pos_;
    out.type = JsonValue::Type::Array;
    skipWs();
    if (pos_ < src_.size() && src_[pos_] == ']') {
      ++pos_;
      return true;
    }
    while (pos_ < src_.size()) {
      JsonValue item;
      if (!parseValue(item)) return false;
      out.array.push_back(std::move(item));
      skipWs();
      if (pos_ >= src_.size()) return false;
      if (src_[pos_] == ',') {
        ++pos_;
        continue;
      }
      if (src_[pos_] == ']') {
        ++pos_;
        return true;
      }
      return false;
    }
    return false;
  }

  bool parseObject(JsonValue& out) {
    ++pos_;
    out.type = JsonValue::Type::Object;
    skipWs();
    if (pos_ < src_.size() && src_[pos_] == '}') {
      ++pos_;
      return true;
    }
    while (pos_ < src_.size()) {
      skipWs();
      std::string key;
      if (!parseString(key)) return false;
      skipWs();
      if (pos_ >= src_.size() || src_[pos_] != ':') return false;
      ++pos_;
      JsonValue value;
      if (!parseValue(value)) return false;
      out.object.emplace(std::move(key), std::move(value));
      skipWs();
      if (pos_ >= src_.size()) return false;
      if (src_[pos_] == ',') {
        ++pos_;
        continue;
      }
      if (src_[pos_] == '}') {
        ++pos_;
        return true;
      }
      return false;
    }
    return false;
  }
};

std::string base64Encode(const uint8_t* data, size_t len) {
  static const char* kTable =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  out.reserve(((len + 2) / 3) * 4);
  size_t i = 0;
  while (i + 3 <= len) {
    uint32_t n = (static_cast<uint32_t>(data[i]) << 16) |
                 (static_cast<uint32_t>(data[i + 1]) << 8) |
                 static_cast<uint32_t>(data[i + 2]);
    out.push_back(kTable[(n >> 18) & 63]);
    out.push_back(kTable[(n >> 12) & 63]);
    out.push_back(kTable[(n >> 6) & 63]);
    out.push_back(kTable[n & 63]);
    i += 3;
  }
  if (i < len) {
    uint32_t n = static_cast<uint32_t>(data[i]) << 16;
    if (i + 1 < len) n |= static_cast<uint32_t>(data[i + 1]) << 8;
    out.push_back(kTable[(n >> 18) & 63]);
    out.push_back(kTable[(n >> 12) & 63]);
    out.push_back(i + 1 < len ? kTable[(n >> 6) & 63] : '=');
    out.push_back('=');
  }
  return out;
}

// ── PCM WAV reader (16/24/32-bit int or 32-bit float, mono downmix) ──────────

uint32_t readLe(const unsigned char* p, int n) {
  uint32_t v = 0;
  for (int i = n; i-- > 0;) v = (v << 8) | p[i];
  return v;
}

bool readWavFile(const std::string& path, std::vector<float>& out, int& rate) {
  std::ifstream f(path, std::ios::binary);
  if (!f) return false;
  const std::vector<unsigned char> b(
      (std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
  if (b.size() < 12 || std::memcmp(&b[0], "RIFF", 4) != 0 ||
      std::memcmp(&b[8], "WAVE", 4) != 0) {
    return false;
  }
  uint32_t format = 0, channels = 0, bits = 0;
  for (size_t at = 12; at + 8 <= b.size();) {
    const size_t size = readLe(&b[at + 4], 4);
    const size_t body = at + 8;
    const size_t left = b.size() - body;
    if (std::memcmp(&b[at], "fmt ", 4) == 0 && size >= 16 && left >= 16) {
      format = readLe(&b[body], 2);
      channels = readLe(&b[body + 2], 2);
      rate = static_cast<int>(readLe(&b[body + 4], 4));
      bits = readLe(&b[body + 14], 2);
      if (format == 0xFFFE && size >= 26 && left >= 26) {
        format = readLe(&b[body + 24], 2);
      }
    } else if (std::memcmp(&b[at], "data", 4) == 0) {
      const bool is_float = (format == 3 && bits == 32);
      if (channels == 0 ||
          (!is_float && (format != 1 || (bits != 16 && bits != 24 && bits != 32)))) {
        return false;
      }
      const size_t w = bits / 8;
      const size_t n = (size < left ? size : left) / (w * channels);
      out.assign(n, 0.0f);
      for (size_t i = 0; i < n * channels; ++i) {
        const uint32_t v = readLe(&b[body + i * w], static_cast<int>(w));
        float x = 0.0f;
        if (is_float) {
          std::memcpy(&x, &v, 4);
        } else {
          x = static_cast<float>(
              static_cast<double>(static_cast<int32_t>(v << (32 - bits))) /
              2147483648.0);
        }
        out[i / channels] += x / static_cast<float>(channels);
      }
      return true;
    }
    if (size > left) break;
    at = body + size + (size & 1);
  }
  return false;
}

std::vector<std::string> describeVoiceWarnings(uint32_t bits) {
  std::vector<std::string> out;
  if (bits & NEUTTS_VOICE_WARN_SHORT) {
    out.emplace_back("Recording has under 3 seconds of speech; voice similarity may be lower.");
  }
  if (bits & NEUTTS_VOICE_WARN_LONG) {
    out.emplace_back("Recording has over 15 seconds of speech; every synthesis call will be slower.");
  }
  if (bits & NEUTTS_VOICE_WARN_EDGE_NOISE) {
    out.emplace_back("Noise detected near the start or end of the recording.");
  }
  if (bits & NEUTTS_VOICE_WARN_TIMING) {
    out.emplace_back("Some word timings in the reference recording may be slightly off.");
  }
  if (bits & NEUTTS_VOICE_WARN_TRANSCRIPT) {
    out.emplace_back("The transcript does not appear to match every word spoken in the recording.");
  }
  if (bits & NEUTTS_VOICE_WARN_NOISY) {
    out.emplace_back("Steady background noise detected; the cloned voice may carry it.");
  }
  if (bits & NEUTTS_VOICE_WARN_PHONE) {
    out.emplace_back("Phone-call bandwidth detected; the cloned voice will sound narrower.");
  }
  if (bits & NEUTTS_VOICE_WARN_ECHO) {
    out.emplace_back("Room echo detected; the cloned voice may carry reverb.");
  }
  return out;
}

// ── Command queue filled by the stdin reader thread ──────────────────────────

struct Queue {
  std::mutex mutex;
  std::condition_variable cv;
  std::deque<std::pair<int, JsonValue>> items;
  bool eof = false;
};

Queue g_queue;

void readerThread() {
  std::string line;
  while (std::getline(std::cin, line)) {
    size_t start = line.find_first_not_of(" \t\r\n");
    if (start == std::string::npos) continue;
    JsonValue value;
    JsonParser parser(line);
    if (!parser.parse(value) || !value.isObject()) {
      continue;
    }
    const std::string cmd = value.stringOr("cmd");
    const int id = value.intOr("id", 0);
    if (cmd == "cancel") {
      g_cancel.store(true);
      continue;
    }
    if (cmd == "quit") {
      g_cancel.store(true);
    }
    {
      std::lock_guard<std::mutex> lock(g_queue.mutex);
      g_queue.items.emplace_back(id, std::move(value));
    }
    g_queue.cv.notify_one();
  }
  {
    std::lock_guard<std::mutex> lock(g_queue.mutex);
    g_queue.eof = true;
  }
  g_queue.cv.notify_one();
}

bool popCommand(std::pair<int, JsonValue>& out) {
  std::unique_lock<std::mutex> lock(g_queue.mutex);
  g_queue.cv.wait(lock, [] { return !g_queue.items.empty() || g_queue.eof; });
  if (g_queue.items.empty()) return false;
  out = std::move(g_queue.items.front());
  g_queue.items.pop_front();
  return true;
}

// ── Model & cached voice state ───────────────────────────────────────────────

neutts_model* g_model = nullptr;
std::map<std::string, neutts_voice*> g_voices;

struct SpeakContext {
  int id = 0;
  int chunk_index = 0;
  std::vector<std::pair<std::string, std::pair<double, double>>> words;
};

int onAudio(const float* pcm, size_t samples, void* user_data) {
  auto* ctx = static_cast<SpeakContext*>(user_data);
  if (!ctx || !pcm || samples == 0) return 1;
  if (g_cancel.load()) return 0;  // immediate barge-in abort

  const size_t bytes = samples * sizeof(float);
  const std::string b64 =
      base64Encode(reinterpret_cast<const uint8_t*>(pcm), bytes);

  std::string line;
  line.reserve(b64.size() + 128);
  line += "{\"id\":";
  line += std::to_string(ctx->id);
  line += ",\"type\":\"audio\",\"pcmBase64\":\"";
  line += b64;
  line += "\",\"samples\":";
  line += std::to_string(samples);
  line += ",\"sampleRate\":";
  line += std::to_string(NEUTTS_SAMPLE_RATE);
  line += ",\"chunkIndex\":";
  line += std::to_string(ctx->chunk_index++);
  line += "}";
  writeLine(line);
  return 1;
}

void onWord(int /*index*/, const char* word, double start_seconds, double end_seconds, void* user_data) {
  auto* ctx = static_cast<SpeakContext*>(user_data);
  if (!ctx || !word) return;
  ctx->words.emplace_back(std::string(word), std::make_pair(start_seconds, end_seconds));
}

void emitWords(SpeakContext& ctx) {
  if (ctx.words.empty()) return;
  std::string line = "{\"id\":" + std::to_string(ctx.id) + ",\"type\":\"words\",\"words\":[";
  for (size_t i = 0; i < ctx.words.size(); ++i) {
    if (i > 0) line += ",";
    line += "{\"word\":";
    line += quote(ctx.words[i].first);
    line += ",\"start\":";
    line += std::to_string(ctx.words[i].second.first);
    line += ",\"end\":";
    line += std::to_string(ctx.words[i].second.second);
    line += "}";
  }
  line += "]}";
  writeLine(line);
}

std::string lastErrorOr(const char* fallback) {
  const char* msg = neutts_last_error();
  return (msg && msg[0]) ? std::string(msg) : std::string(fallback);
}

void writeError(int id, const std::string& message) {
  writeLine("{\"id\":" + std::to_string(id) + ",\"ok\":false,\"error\":" + quote(message) + "}");
}

void writeOk(int id) {
  writeLine("{\"id\":" + std::to_string(id) + ",\"ok\":true}");
}

void closeModel() {
  for (auto& kv : g_voices) {
    if (kv.second) neutts_voice_close(kv.second);
  }
  g_voices.clear();
  if (g_model) {
    neutts_model_close(g_model);
    g_model = nullptr;
  }
}

neutts_voice* getOrOpenVoice(const std::string& voice_path,
                             const std::string& voice_text,
                             const std::string& voice_lang,
                             std::string& err) {
  const std::string key = voice_path + "\x1f" + voice_text + "\x1f" + voice_lang;
  auto it = g_voices.find(key);
  if (it != g_voices.end()) return it->second;

  neutts_voice* voice = nullptr;
  const neutts_status st = neutts_voice_open(
      g_model, voice_path.c_str(), voice_text.c_str(), voice_lang.c_str(), &voice);
  if (st != NEUTTS_OK || !voice) {
    err = lastErrorOr("neutts_voice_open failed");
    return nullptr;
  }
  g_voices.emplace(key, voice);
  return voice;
}

void handleInit(int id, const JsonValue& cmd) {
  closeModel();
  const std::string backbone = cmd.stringOr("backbone");
  const std::string decoder = cmd.stringOr("decoder");
  const std::string data_dir = cmd.stringOr("dataDir");
  if (backbone.empty() || decoder.empty()) {
    writeError(id, "init requires backbone and decoder paths");
    return;
  }

  neutts_options options = neutts_options_default();
  options.n_threads = cmd.intOr("threads", 0);
  options.data_dir = data_dir.empty() ? nullptr : data_dir.c_str();
  options.neural_engine = NEUTTS_NEURAL_ENGINE_BACKGROUND;
  options.telemetry = 0;  // LAWS/VOICE.md: telemetry is never enabled.

  const neutts_status st =
      neutts_model_open(backbone.c_str(), decoder.c_str(), &options, &g_model);
  if (st != NEUTTS_OK || !g_model) {
    g_model = nullptr;
    writeError(id, lastErrorOr("neutts_model_open failed"));
    return;
  }
  std::string line = "{\"id\":" + std::to_string(id) +
                     ",\"ok\":true,\"sampleRate\":" + std::to_string(NEUTTS_SAMPLE_RATE) + "}";
  writeLine(line);
}

void handleSpeak(int id, const JsonValue& cmd) {
  if (!g_model) {
    writeError(id, "NeuTTS model is not initialised. Send init first.");
    return;
  }
  const std::string text = cmd.stringOr("text");
  if (text.empty()) {
    writeError(id, "speak text is empty");
    return;
  }
  const std::string voice_path = cmd.stringOr("voicePath");
  const std::string voice_text = cmd.stringOr("voiceText");
  const std::string voice_lang = cmd.stringOr("voiceLang", "en");
  const std::string lang = cmd.stringOr("lang", "en");
  if (voice_path.empty()) {
    writeError(id, "speak voicePath is required");
    return;
  }

  std::string voice_err;
  neutts_voice* voice = getOrOpenVoice(voice_path, voice_text, voice_lang, voice_err);
  if (!voice) {
    writeError(id, voice_err);
    return;
  }

  g_cancel.store(false);
  SpeakContext ctx;
  ctx.id = id;

  neutts_stream_options stream = neutts_stream_options_default();
  stream.sentences = 1;  // stream sentence by sentence (~30s limit, low TTFA)
  const uint64_t seed = cmd.uint64Or("seed", 0);

  const neutts_status st = neutts_synthesize_stream_ex(
      g_model, voice, text.c_str(), lang.c_str(), seed,
      &stream, &onAudio, nullptr, &onWord, &ctx, nullptr);

  if (st != NEUTTS_OK && !g_cancel.load()) {
    writeError(id, lastErrorOr("neutts_synthesize_stream_ex failed"));
    return;
  }

  emitWords(ctx);
  writeLine("{\"id\":" + std::to_string(id) + ",\"type\":\"done\"}");
}

void handleClone(int id, const JsonValue& cmd) {
  if (!g_model) {
    writeError(id, "NeuTTS model is not initialised. Send init first.");
    return;
  }
  const std::string encoder = cmd.stringOr("encoder");
  const std::string wav = cmd.stringOr("wavPath");
  const std::string out = cmd.stringOr("outMtvPath");
  const std::string transcript = cmd.stringOr("transcript");
  const std::string voice_lang = cmd.stringOr("voiceLang", "en");
  if (encoder.empty() || wav.empty() || out.empty()) {
    writeError(id, "clone requires encoder, wavPath, and outMtvPath");
    return;
  }
  if (transcript.empty()) {
    writeError(id, "clone requires a transcript of the reference recording");
    return;
  }

  std::vector<float> samples;
  int sample_rate = 0;
  if (!readWavFile(wav, samples, sample_rate) || samples.empty() || sample_rate <= 0) {
    writeError(id, "Could not decode reference WAV file for voice cloning.");
    return;
  }

  uint32_t warn_bits = 0;
  const neutts_status st = neutts_voice_create_ex(
      g_model, encoder.c_str(), samples.data(), samples.size(), sample_rate,
      transcript.c_str(), voice_lang.c_str(), out.c_str(), &warn_bits);
  if (st != NEUTTS_OK) {
    writeError(id, lastErrorOr("neutts_voice_create_ex failed"));
    return;
  }

  const auto warnings = describeVoiceWarnings(warn_bits);
  std::string line = "{\"id\":" + std::to_string(id) + ",\"ok\":true,\"warnings\":[";
  for (size_t i = 0; i < warnings.size(); ++i) {
    if (i > 0) line += ",";
    line += quote(warnings[i]);
  }
  line += "]}";
  writeLine(line);
}

void handlePing(int id) {
  writeOk(id);
}

}  // namespace

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);

  std::thread reader(readerThread);
  reader.detach();

  std::pair<int, JsonValue> cmd;
  while (popCommand(cmd)) {
    const int id = cmd.first;
    const JsonValue& value = cmd.second;
    const std::string name = value.stringOr("cmd");
    if (name == "init") {
      handleInit(id, value);
    } else if (name == "speak") {
      handleSpeak(id, value);
    } else if (name == "clone") {
      handleClone(id, value);
    } else if (name == "ping") {
      handlePing(id);
    } else if (name == "quit") {
      closeModel();
      writeOk(id);
      std::fflush(stdout);
      std::exit(0);
    } else if (name == "cancel") {
      g_cancel.store(true);
    } else {
      writeError(id, "unknown command: " + name);
    }
  }

  closeModel();
  return 0;
}
