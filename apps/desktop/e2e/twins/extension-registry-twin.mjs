/**
 * Digital twin of the static GitHub Pages extension registry for E2E rigs.
 *
 * Serves `registry/registry.json` and package payloads over loopback HTTP,
 * records every request (URL + headers) so the rig can prove zero-leak checks,
 * and allows mutating the published version of any package (or serving a
 * tampered SHA-256 payload) mid-test.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

export function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

export async function startExtensionRegistryTwin(registryRoot) {
  const initialIndex = JSON.parse(
    fs.readFileSync(path.join(registryRoot, "registry.json"), "utf8"),
  );
  const payloads = new Map();
  for (const pkg of initialIndex.packages) {
    const filePath = path.join(registryRoot, pkg.url);
    payloads.set(pkg.url, fs.readFileSync(filePath, "utf8"));
  }

  let index = structuredClone(initialIndex);
  const requests = [];

  const server = http.createServer((req, res) => {
    const rawUrl = req.url ?? "/";
    requests.push({
      method: req.method ?? "GET",
      url: rawUrl,
      headers: { ...req.headers },
      at: new Date().toISOString(),
    });
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    if (parsed.pathname === "/registry/registry.json") {
      res
        .writeHead(200, { "content-type": "application/json; charset=utf-8" })
        .end(JSON.stringify(index, null, 2));
      return;
    }
    if (parsed.pathname.startsWith("/registry/")) {
      const rel = parsed.pathname.slice("/registry/".length);
      const body = payloads.get(rel);
      if (body !== undefined) {
        const ct = rel.endsWith(".json")
          ? "application/json; charset=utf-8"
          : "text/html; charset=utf-8";
        res.writeHead(200, { "content-type": ct }).end(body);
        return;
      }
    }
    res.writeHead(404, { "content-type": "text/plain" }).end("not found");
  });

  const port = await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve(typeof addr === "object" && addr ? addr.port : 0);
    });
  });

  return {
    port,
    indexUrl: `http://127.0.0.1:${port}/registry/registry.json`,
    requests,
    publishPackageUpdate({ kind, id, version, changelog, payload, tamperSha256 }) {
      const target = index.packages.find((p) => p.kind === kind && p.id === id);
      if (!target) throw new Error(`Package not found in twin: ${kind}/${id}`);
      payloads.set(target.url, payload);
      target.version = version;
      target.changelog = changelog;
      target.bytes = Buffer.byteLength(payload, "utf8");
      target.sha256 = tamperSha256 ?? sha256(payload);
    },
    addPackage(pkgEntry, payload) {
      payloads.set(pkgEntry.url, payload);
      index.packages.push({
        ...pkgEntry,
        bytes: Buffer.byteLength(payload, "utf8"),
      });
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
