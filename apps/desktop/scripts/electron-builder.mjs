/**
 * The one place electron-builder is invoked from.
 *
 * `package.mjs` (a dev build: `release/win-unpacked/` or `release/mac-arm64/`)
 * and `release.mjs` (a shippable build: Windows NSIS/zip or macOS DMG/zip)
 * differ only in the platform and flags they pass, so they share this.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const require = createRequire(import.meta.url);

/**
 * @param {string[]} extraArgs flags for electron-builder, after `--win` / `--mac`
 * @param {{ platform?: "win" | "mac" }} [options]
 * @returns {Promise<void>} rejects when the build fails
 */
export function runElectronBuilder(extraArgs = [], { platform = "win" } = {}) {
  if (platform !== "win" && platform !== "mac") {
    throw new Error(`unsupported electron-builder platform: ${platform}`);
  }

  // An unsigned private build by default: never let electron-builder go looking
  // for a signing identity on this machine unless the caller explicitly enables it.
  if (process.env.CSC_IDENTITY_AUTO_DISCOVERY === undefined) {
    process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
  }

  const builderPkgPath = require.resolve("electron-builder/package.json");
  const builderPkg = require(builderPkgPath);
  const binField = builderPkg.bin;
  const binRel =
    typeof binField === "string" ? binField : binField["electron-builder"];
  if (!binRel) {
    throw new Error("electron-builder package.json is missing bin");
  }
  const builderBin = path.join(path.dirname(builderPkgPath), binRel);

  // npm workspaces hoist electron to the repo root; electron-builder 26 only
  // reads apps/desktop/node_modules/electron and otherwise treats "^35.0.0" as
  // an unresolvable range. Pass the installed version explicitly.
  const electronPkg = require(require.resolve("electron/package.json"));
  if (!electronPkg.version) {
    throw new Error("electron package.json is missing version");
  }

  const platformFlag = platform === "mac" ? "--mac" : "--win";

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        builderBin,
        platformFlag,
        `--config.electronVersion=${electronPkg.version}`,
        ...extraArgs,
      ],
      { cwd: root, stdio: "inherit", env: process.env },
    );

    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) {
        reject(new Error(`electron-builder was killed by ${signal}`));
        return;
      }
      if (code) {
        reject(new Error(`electron-builder exited ${code}`));
        return;
      }
      resolve();
    });
  });
}
