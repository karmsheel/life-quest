import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  choiceFromLegacyVariant,
  defaultAreaIconId,
  DOMAIN_PICKER_MODES,
  layerDomainPicker,
  mergeDomainPickerOverride,
  parseDomainPickerChoice,
  parseDomainPickerOverride,
  resolveAreaIconId,
  resolveDomainPicker,
} from "../shared/domain-picker.ts";
import { layerChrome, parseThemeFile, resolveChrome } from "../shared/theme-file.ts";

const baseFile = {
  name: "lens",
  label: "Lens",
};

describe("domain picker modes & options", () => {
  it("ships the six major modes and resolves each recipe", () => {
    assert.deepEqual(DOMAIN_PICKER_MODES, [
      "life-mark",
      "named-strip",
      "initials",
      "icons",
      "stack",
      "dropdown",
    ]);
    assert.deepEqual(resolveDomainPicker({ mode: "life-mark" }), {
      arrangement: "centre",
      mark: "circle",
      labels: "names",
      chips: "segment",
    });
    assert.deepEqual(resolveDomainPicker({ mode: "named-strip" }), {
      arrangement: "leading",
      mark: "chip",
      labels: "names",
      chips: "segment",
    });
    assert.deepEqual(resolveDomainPicker({ mode: "initials" }), {
      arrangement: "centre",
      mark: "circle",
      labels: "initials",
      chips: "segment",
    });
    assert.deepEqual(resolveDomainPicker({ mode: "icons" }), {
      arrangement: "leading",
      mark: "chip",
      labels: "icons",
      chips: "segment",
    });
    assert.deepEqual(resolveDomainPicker({ mode: "stack" }), {
      arrangement: "stack",
      mark: "chip",
      labels: "names",
      chips: "segment",
    });
    assert.deepEqual(resolveDomainPicker({ mode: "dropdown" }), {
      arrangement: "dropdown",
      mark: "chip",
      labels: "names",
      chips: "segment",
    });
  });

  it("preserves showDots and areaIcons across mode switches and layering", () => {
    const step1 = mergeDomainPickerOverride(undefined, { showDots: true });
    assert.equal(step1.mode, undefined);
    assert.equal(step1.showDots, true);

    const step2 = mergeDomainPickerOverride(step1, {
      areaIcons: { health: "flame", career: "target" },
    });
    assert.deepEqual(step2.areaIcons, { health: "flame", career: "target" });
    assert.equal(step2.showDots, true);

    const step3 = mergeDomainPickerOverride(step2, { mode: "dropdown" });
    assert.equal(step3.mode, "dropdown");
    assert.equal(step3.showDots, true);
    assert.deepEqual(step3.areaIcons, { health: "flame", career: "target" });

    // Clearing one icon keeps the other.
    const step4 = mergeDomainPickerOverride(step3, {
      areaIcons: { health: null },
    });
    assert.deepEqual(step4.areaIcons, { career: "target" });

    // Resetting all icons clears areaIcons completely.
    const step5 = mergeDomainPickerOverride(step4, { areaIcons: null });
    assert.equal(step5.areaIcons, undefined);
  });

  it("provides sensible defaults and resolves area icon overrides", () => {
    assert.equal(defaultAreaIconId("life"), "compass");
    assert.equal(defaultAreaIconId("health"), "heart-pulse");
    assert.equal(defaultAreaIconId("mind"), "brain");
    assert.equal(defaultAreaIconId("financial"), "wallet");
    assert.equal(defaultAreaIconId("business"), "briefcase");
    assert.equal(defaultAreaIconId("relationships"), "users");
    assert.equal(defaultAreaIconId("spiritual"), "sun");
    assert.equal(defaultAreaIconId("career"), "rocket");
    assert.equal(defaultAreaIconId("creative-arts", "Creative Arts"), "palette");

    assert.equal(
      resolveAreaIconId("health", { health: "dumbbell" }),
      "dumbbell",
    );
    assert.equal(resolveAreaIconId("health", {}), "heart-pulse");
  });

  it("layers theme and operator showDots & areaIcons cleanly", () => {
    const layered = layerDomainPicker(
      { mode: "icons", showDots: false, areaIcons: { health: "heart" } },
      { showDots: true, areaIcons: { business: "building-2" } },
    );
    assert.equal(layered.mode, "icons");
    assert.equal(layered.showDots, true);
    assert.deepEqual(layered.areaIcons, {
      health: "heart",
      business: "building-2",
    });
  });

  it("validates mode, showDots, areaIcons, and legacy recipe fields by name", () => {
    const badMode = parseDomainPickerChoice(
      { mode: "orb" },
      "chrome.domainPicker",
    );
    assert.equal(badMode.ok, false);
    if (!badMode.ok) {
      assert.match(badMode.error, /chrome\.domainPicker\.mode must be one of/);
    }

    const badDots = parseDomainPickerChoice(
      { mode: "dropdown", showDots: "yes" },
      "chrome.domainPicker",
    );
    assert.equal(badDots.ok, false);
    if (!badDots.ok) {
      assert.equal(badDots.error, "chrome.domainPicker.showDots must be a boolean");
    }

    const badIcon = parseDomainPickerChoice(
      { mode: "icons", areaIcons: { health: "not-a-real-icon" } },
      "chrome.domainPicker",
    );
    assert.equal(badIcon.ok, false);
    if (!badIcon.ok) {
      assert.match(
        badIcon.error,
        /chrome\.domainPicker\.areaIcons\.health must be one of/,
      );
    }

    const goodOverride = parseDomainPickerOverride(
      { showDots: true, areaIcons: { health: "flame" } },
      "domainPicker",
    );
    assert.equal(goodOverride.ok, true);
    if (goodOverride.ok) {
      assert.equal(goodOverride.value.mode, undefined);
      assert.equal(goodOverride.value.showDots, true);
      assert.deepEqual(goodOverride.value.areaIcons, { health: "flame" });
    }
  });
});

describe("domain picker and legacy variant compatibility", () => {
  it("maps a variant-only file onto the shape that variant already drew", () => {
    assert.deepEqual(choiceFromLegacyVariant("segmented"), { mode: "life-mark" });
    assert.deepEqual(choiceFromLegacyVariant("pill"), {
      mode: "life-mark",
      recipe: { chips: "pill" },
    });
    assert.equal(choiceFromLegacyVariant("icons").mode, "initials");
    assert.equal(choiceFromLegacyVariant("list").mode, "stack");

    const icons = resolveChrome({
      domainSwitcher: { place: "left-rail", variant: "icons", frame: "pill" },
    });
    assert.equal(icons.domainPicker.mode, "initials");
    assert.equal(resolveDomainPicker(icons.domainPicker).labels, "initials");

    const list = resolveChrome({
      domainSwitcher: { place: "left-rail", variant: "list", frame: "bare" },
    });
    assert.equal(list.domainPicker.mode, "stack");
    assert.equal(resolveDomainPicker(list.domainPicker).arrangement, "stack");
  });

  it("lets a named domainPicker win over a leftover variant", () => {
    const worn = resolveChrome({
      domainSwitcher: { place: "titlebar-center", variant: "list", frame: "pill" },
      domainPicker: { mode: "dropdown", showDots: true },
    });
    assert.equal(worn.domainPicker.mode, "dropdown");
    assert.equal(worn.domainPicker.showDots, true);
    assert.equal(resolveDomainPicker(worn.domainPicker).arrangement, "dropdown");
  });

  it("layers an operator option onto a variant-only theme without pinning the mode", () => {
    const worn = layerChrome(
      { domainSwitcher: { place: "titlebar-center", variant: "icons", frame: "pill" } },
      { domainPicker: { showDots: true } },
    );
    assert.equal(worn.domainPicker.mode, "initials");
    assert.equal(worn.domainPicker.showDots, true);
  });

  it("parses new modes, showDots, and areaIcons in a full theme file", () => {
    const good = parseThemeFile({
      ...baseFile,
      chrome: {
        domainPicker: {
          mode: "icons",
          showDots: true,
          areaIcons: { health: "dumbbell", life: "sparkles" },
        },
      },
    });
    assert.equal(good.ok, true);
    if (good.ok) {
      assert.equal(good.theme.chrome?.domainPicker?.mode, "icons");
      assert.equal(good.theme.chrome?.domainPicker?.showDots, true);
      assert.deepEqual(good.theme.chrome?.domainPicker?.areaIcons, {
        health: "dumbbell",
        life: "sparkles",
      });
    }
  });
});
