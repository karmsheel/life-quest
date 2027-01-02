export const SPLASH_FLOOR_MS = 0;

export type SplashHoldInput = {
  elapsedMs: number;
  booting: boolean;
};

/**
 * Pure hold/dismiss for the cold-start splash.
 *
 * The splash covers the app's OWN boot — the renderer bundle, the first vault
 * read — and nothing else. It deliberately does not wait on the companion.
 *
 * There is no artificial time floor: the splash leaves the moment the first
 * boot finishes (`booting` false), so a fast launch is not held on screen for a
 * fixed 1.5 seconds. `SPLASH_FLOOR_MS` stays exported for the rigs that read
 * the budget and as the one place to add a floor back if a launch ever needs
 * one; `elapsedMs < 0` is never true, so today it contributes no hold.
 *
 * `companionEnsure` spawns the Hermes CLI and, on the path where the host
 * gateway is not already serving the profile, runs `hermes config set` twice and
 * a `gateway ensure` (45s per command) before polling for health for up to 90
 * seconds. The companion's own boot surface reports that wait — the same
 * `.welcome` pane, carrying what it is doing, a Recheck and the profile picker.
 */
export function shouldHoldSplash(input: SplashHoldInput): boolean {
  if (input.booting) return true;
  return input.elapsedMs < SPLASH_FLOOR_MS;
}
