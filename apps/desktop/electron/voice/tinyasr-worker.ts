/**
 * Dedicated Node `worker_threads` host for TinyASR WebAssembly inference.
 *
 * Keeps CPU speech recognition off Electron's main thread and keeps renderer
 * CSP strictly free of `'wasm-unsafe-eval'` / `worker-src`.
 */
import fs from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import {
  TinyAsrWasmEngine,
  type TinyAsrContextBias,
} from "./tinyasr-wasm.ts";

type WorkerRequest =
  | {
      id: number;
      type: "load";
      packId: string;
      asrPath: string;
      vadPath: string;
      paraPath?: string | null;
    }
  | {
      id: number;
      type: "transcribeFile";
      packId: string;
      pcm: Float32Array;
      language: string;
      beam?: number;
      context?: TinyAsrContextBias;
    }
  | {
      id: number;
      type: "sessionStart";
      packId: string;
      language: string;
      beam?: number;
      context?: TinyAsrContextBias;
    }
  | {
      id: number;
      type: "sessionPush";
      pcm: Float32Array;
    }
  | {
      id: number;
      type: "sessionFinish";
    }
  | {
      id: number;
      type: "sessionAbort";
    }
  | {
      id: number;
      type: "dispose";
    };

const port = parentPort;
if (!port) {
  throw new Error("tinyasr-worker must run inside a Node worker thread.");
}

const initData = workerData as { wasmDir: string };
const engine = TinyAsrWasmEngine.instantiateFromDir(initData.wasmDir);

port.postMessage({
  type: "ready",
  variant: engine.getVariant(),
  version: engine.getVersion(),
});

port.on("message", (msg: WorkerRequest) => {
  try {
    switch (msg.type) {
      case "load": {
        const asrBytes = fs.readFileSync(msg.asrPath);
        const vadBytes = fs.readFileSync(msg.vadPath);
        const paraBytes =
          msg.paraPath && fs.existsSync(msg.paraPath)
            ? fs.readFileSync(msg.paraPath)
            : null;
        const info = engine.loadModel(msg.packId, asrBytes, vadBytes, paraBytes);
        port.postMessage({ id: msg.id, ok: true, value: info });
        break;
      }
      case "transcribeFile": {
        const pcm =
          msg.pcm instanceof Float32Array
            ? msg.pcm
            : new Float32Array(msg.pcm);
        const result = engine.transcribeFile(msg.packId, pcm, msg.language, {
          beam: msg.beam,
          context: msg.context,
        });
        port.postMessage({ id: msg.id, ok: true, value: result });
        break;
      }
      case "sessionStart": {
        engine.startSession(msg.packId, msg.language, {
          beam: msg.beam,
          context: msg.context,
        });
        port.postMessage({ id: msg.id, ok: true, value: true });
        break;
      }
      case "sessionPush": {
        const pcm =
          msg.pcm instanceof Float32Array
            ? msg.pcm
            : new Float32Array(msg.pcm);
        const update = engine.pushSessionPcm(pcm);
        port.postMessage({ id: msg.id, ok: true, value: update });
        break;
      }
      case "sessionFinish": {
        const update = engine.finishSession();
        port.postMessage({ id: msg.id, ok: true, value: update });
        break;
      }
      case "sessionAbort": {
        engine.abortSession();
        port.postMessage({ id: msg.id, ok: true, value: true });
        break;
      }
      case "dispose": {
        engine.dispose();
        port.postMessage({ id: msg.id, ok: true, value: true });
        break;
      }
    }
  } catch (error) {
    port.postMessage({
      id: msg.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
});
