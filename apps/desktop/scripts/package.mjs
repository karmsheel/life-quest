/**
 * `npm run package` / `npm run package:mac` — a dev build, for running the app
 * without `npm run dev`.
 *
 * `--dir` pins the output to the unpacked folder regardless of what
 * `electron-builder.yml` lists, so this stays fast and produces no installers.
 * `npm run release` / `npm run release:mac` are the shippable builds.
 */
import { runElectronBuilder } from "./electron-builder.mjs";

const isMac = process.argv.includes("--mac");
if (isMac && process.platform !== "darwin") {
  console.error(
    "[package] macOS builds require macOS (`codesign` is needed to reset the ad-hoc signature after electronFuses).",
  );
  process.exit(1);
}

try {
  await runElectronBuilder(["--dir"], { platform: isMac ? "mac" : "win" });
} catch (err) {
  console.error(err);
  process.exit(1);
}
