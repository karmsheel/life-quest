#!/usr/bin/env node
/**
 * E2E digital twin for `neutts-worker` (`native/neutts-worker/`).
 *
 * Implements the same NDJSON stdio protocol in Node so the voice engine rig can
 * prove the Electron-main client without compiling libneutts:
 *  - records `NEUTTS_TELEMETRY` / `DO_NOT_TRACK` from its spawn env
 *  - streams 24 kHz float32 PCM chunks and word timings
 *  - honours `cancel` between chunks (barge-in)
 *  - writes a fake `.mtv` and returns a quality warning on `clone`
 *  - exits 0 on `quit`
 */
import fs from "node:fs";

const args = process.argv.slice(2);
const stateFlagIndex = args.indexOf("--state-file");
const stateFile = stateFlagIndex >= 0 ? args[stateFlagIndex + 1] : null;

const state = {
  env: {
    NEUTTS_TELEMETRY: process.env.NEUTTS_TELEMETRY ?? null,
    DO_NOT_TRACK: process.env.DO_NOT_TRACK ?? null,
  },
  events: [],
  init: null,
  cancelled: 0,
  quit: false,
  exited: false,
};

function flushState() {
  if (!stateFile) return;
  try {
    fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  } catch {
    // Best-effort evidence file.
  }
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function makePcmBase64(chunkIndex) {
  const samples = 1200; // 50 ms at 24 kHz
  const out = Buffer.alloc(samples * 4);
  for (let i = 0; i < samples; i += 1) {
    const sample = Math.sin((2 * Math.PI * 440 * (chunkIndex * samples + i)) / 24000) * 0.12;
    out.writeFloatLE(sample, i * 4);
  }
  return out.toString("base64");
}

let active = null;

async function handleSpeak(id, cmd) {
  state.events.push({
    type: "speak",
    id,
    text: cmd.text,
    voicePath: cmd.voicePath,
    voiceLang: cmd.voiceLang,
    lang: cmd.lang,
  });
  flushState();
  const token = { id, cancelled: false };
  active = token;
  send({
    id,
    type: "words",
    words: [{ word: String(cmd.text ?? "").split(/\s+/)[0] || "word", start: 0, end: 0.05 }],
  });
  for (let chunkIndex = 0; chunkIndex < 4; chunkIndex += 1) {
    await new Promise((resolve) => setTimeout(resolve, 35));
    if (token.cancelled || active !== token) {
      send({ id, type: "done", cancelled: true });
      if (active === token) active = null;
      return;
    }
    send({
      id,
      type: "audio",
      pcmBase64: makePcmBase64(chunkIndex),
      samples: 1200,
      sampleRate: 24000,
      chunkIndex,
    });
  }
  if (active === token) active = null;
  send({ id, type: "done" });
}

function handleLine(line) {
  let cmd;
  try {
    cmd = JSON.parse(line);
  } catch {
    return;
  }
  if (!cmd || typeof cmd !== "object") return;
  const id = typeof cmd.id === "number" ? cmd.id : 0;
  switch (cmd.cmd) {
    case "init": {
      state.init = {
        backbone: cmd.backbone,
        decoder: cmd.decoder,
        dataDir: cmd.dataDir,
        threads: cmd.threads,
      };
      state.events.push({ type: "init" });
      flushState();
      send({ id, ok: true, sampleRate: 24000 });
      return;
    }
    case "speak": {
      void handleSpeak(id, cmd);
      return;
    }
    case "cancel": {
      state.cancelled += 1;
      state.events.push({ type: "cancel", id });
      flushState();
      if (active) active.cancelled = true;
      return;
    }
    case "clone": {
      try {
        if (!fs.existsSync(cmd.encoder)) throw new Error("missing voice encoder");
        if (!fs.existsSync(cmd.wavPath)) throw new Error("missing reference wav");
        fs.writeFileSync(
          cmd.outMtvPath,
          Buffer.from(`FAKE-NEUTTS-MTV:${cmd.transcript ?? ""}`, "utf8"),
        );
        state.events.push({ type: "clone", id, outMtvPath: cmd.outMtvPath });
        flushState();
        send({
          id,
          ok: true,
          warnings: ["Reference clip is short; quality may vary."],
        });
      } catch (error) {
        send({
          id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }
    case "ping": {
      send({ id, ok: true });
      return;
    }
    case "quit": {
      state.quit = true;
      state.events.push({ type: "quit", id });
      flushState();
      send({ id, ok: true });
      setTimeout(() => process.exit(0), 10);
      return;
    }
    default:
      send({ id, ok: false, error: `unknown command: ${String(cmd.cmd)}` });
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (line) handleLine(line);
    newline = buffer.indexOf("\n");
  }
});
process.stdin.on("end", () => {
  flushState();
  process.exit(0);
});
process.on("exit", () => {
  state.exited = true;
  flushState();
});

flushState();
