import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  choiceFromLegacyVariant,
  defaultAreaIconId,
  defaultDomainPickerLocation,
  DOMAIN_PICKER_INDICATORS,
  DOMAIN_PICKER_LOCATIONS,
  DOMAIN_PICKER_MODES,
  layerDomainPicker,
  mergeDomainPickerOverride,
  parseDomainPickerChoice,
  parseDomainPickerOverride,
  resolveAreaIconId,
  resolveDomainPicker,
  resolveDomainPickerIndicator,
  resolveDomainPickerLocation,
} from "../shared/domain-picker.ts";
import { layerChrome, parseThemeFile, resolveChrome } from "../shared/theme-file.ts";

const baseFile = {
  name: "lens",
  label: "Lens",
};

describe("domain picker modes, locations, and area marks", () => {
  it("ships the six major modes, six locations, and four mutually exclusive indicators", () => {
    assert.deepEqual(DOMAIN_PICKER_MODES, [
      "life-mark",
      "named-strip",
      "initials",
      "icons",
      "stack",
      "dropdown",
    ]);
    assert.deepEqual(DOMAIN_PICKER_LOCATIONS, [
      "top-left",
      "top-center",
      "top-right",
      "bottom-left",
      "bottom-center",
      "bottom-right",
    ]);
    assert.deepEqual(DOMAIN_PICKER_INDICATORS, [
      "none",
      "dots",
      "icons",
      "colored-icons",
    ]);
    assert.equal(defaultDomainPickerLocation({ mode: "life-mark" }), "top-center");
    assert.equal(defaultDomainPickerLocation({ mode: "named-strip" }), "top-center");
    assert.equal(defaultDomainPickerLocation({ mode: "initials" }), "top-center");
    assert.equal(defaultDomainPickerLocation({ mode: "icons" }), "top-center");
    assert.equal(defaultDomainPickerLocation({ mode: "stack" }), "top-left");
    assert.equal(defaultDomainPickerLocation({ mode: "dropdown" }), "top-left");
  });

  it("never combines colored dots with icons mode", () => {
    assert.equal(
      resolveDomainPickerIndicator({ mode: "life-mark", indicator: "dots" }),
      "dots",
    );
    assert.equal(
      resolveDomainPickerIndicator({ mode: "icons", indicator: "dots" }),
      "none",
    );
    assert.equal(
      resolveDomainPickerIndicator({ mode: "icons", indicator: "colored-icons" }),
      "colored-icons",
    );
    // Legacy showDots normalizes to dots in non-icon modes, never in icons mode.
    assert.equal(
      resolveDomainPickerIndicator({ mode: "stack", showDots: true }),
      "dots",
    );
    assert.equal(
      resolveDomainPickerIndicator({ mode: "icons", showDots: true }),
      "none",
    );
  });

  it("preserves location, indicator, and areaIcons across patches and layering", () => {
    const step1 = mergeDomainPickerOverride(undefined, {
      location: "bottom-right",
      indicator: "colored-icons",
    });
    assert.equal(step1.mode, undefined);
    assert.equal(step1.location, "bottom-right");
    assert.equal(step1.indicator, "colored-icons");

    const step2 = mergeDomainPickerOverride(step1, {
      areaIcons: { health: "flame", career: "target" },
    });
    assert.deepEqual(step2.areaIcons, { health: "flame", career: "target" });
    assert.equal(step2.location, "bottom-right");
    assert.equal(step2.indicator, "colored-icons");

    const step3 = mergeDomainPickerOverride(step2, { mode: "stack" });
    assert.equal(step3.mode, "stack");
    assert.equal(resolveDomainPickerLocation(step3), "bottom-right");
    assert.equal(step3.indicator, "colored-icons");

    // Resetting location restores mode's default (top-left for stack).
    const step4 = mergeDomainPickerOverride(step3, { location: null });
    assert.equal(step4.location, undefined);
    assert.equal(resolveDomainPickerLocation(step4), "top-left");

    // Clearing one icon keeps the other; null resets all.
    const step5 = mergeDomainPickerOverride(step4, {
      areaIcons: { health: null },
    });
    assert.deepEqual(step5.areaIcons, { career: "target" });
    const step6 = mergeDomainPickerOverride(step5, { areaIcons: null });
    assert.equal(step6.areaIcons, undefined);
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

  it("layers theme and operator location, indicator & areaIcons cleanly", () => {
    const layered = layerDomainPicker(
      {
        mode: "stack",
        location: "top-left",
        indicator: "dots",
        areaIcons: { health: "heart" },
      },
      {
        location: "bottom-center",
        indicator: "colored-icons",
        areaIcons: { business: "building-2" },
      },
    );
    assert.equal(layered.mode, "stack");
    assert.equal(layered.location, "bottom-center");
    assert.equal(layered.indicator, "colored-icons");
    assert.deepEqual(layered.areaIcons, {
      health: "heart",
      business: "building-2",
    });
  });

  it("validates mode, location, indicator, and areaIcons by field name", () => {
    const badMode = parseDomainPickerChoice(
      { mode: "orb" },
      "chrome.domainPicker",
    );
    assert.equal(badMode.ok, false);
    if (!badMode.ok) {
      assert.match(badMode.error, /chrome\.domainPicker\.mode must be one of/);
    }

    const badLocation = parseDomainPickerChoice(
      { mode: "stack", location: "middle" },
      "chrome.domainPicker",
    );
    assert.equal(badLocation.ok, false);
    if (!badLocation.ok) {
      assert.match(
        badLocation.error,
        /chrome\.domainPicker\.location must be one of/,
      );
    }

    const badIndicator = parseDomainPickerChoice(
      { mode: "dropdown", indicator: "dots-and-icons" },
      "chrome.domainPicker",
    );
    assert.equal(badIndicator.ok, false);
    if (!badIndicator.ok) {
      assert.match(
        badIndicator.error,
        /chrome\.domainPicker\.indicator must be one of/,
      );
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
      {
        location: "top-right",
        indicator: "colored-icons",
        areaIcons: { health: "flame" },
      },
      "domainPicker",
    );
    assert.equal(goodOverride.ok, true);
    if (goodOverride.ok) {
      assert.equal(goodOverride.value.mode, undefined);
      assert.equal(goodOverride.value.location, "top-right");
      assert.equal(goodOverride.value.indicator, "colored-icons");
      assert.deepEqual(goodOverride.value.areaIcons, { health: "flame" });
    }
  });
});

describe("domain picker and legacy compatibility", () => {
  it("maps a variant-only file onto the shape that variant already drew", () => {
    assert.deepEqual(choiceFromLegacyVariant("segmented"), { mode: "life-mark" });
    assert.deepEqual(choiceFromLegacyVariant("pill"), {
      mode: "life-mark",
      recipe: { chips: "pill" },
    });
    assert.equal(choiceFromLegacyVariant("icons").mode, "initials");
    assert.equal(choiceFromLegacyVariant("list").mode, "stack");

    const list = resolveChrome({
      domainSwitcher: { place: "left-rail", variant: "list", frame: "bare" },
    });
    assert.equal(list.domainPicker.mode, "stack");
    assert.equal(resolveDomainPicker(list.domainPicker).arrangement, "stack");
  });

  it("normalizes legacy showDots to indicator=dots when parsing", () => {
    const parsed = parseDomainPickerChoice(
      { mode: "dropdown", showDots: true },
      "chrome.domainPicker",
    );
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.value.indicator, "dots");
    }
  });

  it("parses location, indicator, and areaIcons in a full theme file", () => {
    const good = parseThemeFile({
      ...baseFile,
      chrome: {
        domainPicker: {
          mode: "stack",
          location: "top-left",
          indicator: "colored-icons",
          areaIcons: { health: "dumbbell", life: "sparkles" },
        },
      },
    });
    assert.equal(good.ok, true);
    if (good.ok) {
      assert.equal(good.theme.chrome?.domainPicker?.mode, "stack");
      assert.equal(good.theme.chrome?.domainPicker?.location, "top-left");
      assert.equal(good.theme.chrome?.domainPicker?.indicator, "colored-icons");
      assert.deepEqual(good.theme.chrome?.domainPicker?.areaIcons, {
        health: "dumbbell",
        life: "sparkles",
      });
    }
  });

  it("layers operator indicator onto a variant-only theme without pinning mode", () => {
    const worn = layerChrome(
      { domainSwitcher: { place: "titlebar-center", variant: "icons", frame: "pill" } },
      { domainPicker: { indicator: "dots" } },
    );
    assert.equal(worn.domainPicker.mode, "initials");
    assert.equal(worn.domainPicker.indicator, "dots");
  });
});
