"use strict";

const LANE_GAP = 87;
const TRAIL = {
  wide: { half: 134, label: "THREE LANES" },
  single: { half: 53, label: "SINGLE TRACK" },
  ledge: { half: 33, label: "NARROW LEDGE" },
  slope: { half: 48, label: "STEEP DESCENT" },
  climb: { half: 52, label: "UPHILL SCRAMBLE" }
};

function makeSections(index, length, elevation, encounter = null) {
  const first = index === 0;
  const choke = index % 3 === 1 ? "ledge" : "single";
  const descent = index % 3 === 2 ? "ledge" : "slope";
  const layout = first
    ? [["wide", 0], ["single", 1100], ["wide", 1570], ["slope", 2190], ["wide", 2640]]
    : [["wide", 0], [choke, length*.31], ["wide", length*.49], [descent, length*.66], ["wide", length*.81]];
  if (encounter?.type === "climb") {
    layout[1][1] = Math.max(layout[1][1], encounter.at + globalThis.DuskEncounters.CLIMB_STEPS * globalThis.DuskEncounters.CLIMB_STRIDE + 12);
    layout.splice(1, 0, ["climb", encounter.at]);
  }
  return layout.map(([kind, start], position) => {
    const end = layout[position + 1]?.[1] ?? length;
    const grade = kind === "slope" ? -.31 : kind === "climb" ? .66 : kind === "ledge" ? -.044 : kind === "single" ? .025 : 0;
    const section = { kind, start, end, grade, elevation };
    elevation += (end - start) * grade;
    return section;
  });
}

function sectionIndex(segment, along) {
  const index = segment.sections.findIndex(section => along < section.end - 1e-7);
  return index < 0 ? segment.sections.length - 1 : index;
}

function trailHeight(segment, along) {
  const section = segment.sections[sectionIndex(segment, along)];
  return section.elevation + section.grade * Math.max(0, Math.min(along - section.start, section.end - section.start));
}

function trailHalf(segment, along) {
  const index = sectionIndex(segment, along);
  const here = segment.sections[index];
  const after = segment.sections[index + 1];
  const before = segment.sections[index - 1];
  const blend = 76;
  const half = TRAIL[here.kind].half;
  if (before && along - here.start < blend) {
    return half + (TRAIL[before.kind].half - half) * (1 - (along - here.start) / blend) * .5;
  }
  if (after && here.end - along < blend) {
    return half + (TRAIL[after.kind].half - half) * (1 - (here.end - along) / blend) * .5;
  }
  return half;
}

function setupTrail(segment) {
  const { index, length, sections, obstacles, coins, encounter } = segment;
  const addCoins = (at, lane, height = 27, count = 3) => {
    for (let order = 0; order < count; order += 1) coins.push({ at: at + order * 62, lane, height, taken: false });
  };
  const obstacle = (type, at, lane) => obstacles.push({ type, at, lane });

  if (index === 0) {
    addCoins(200, 0);
    addCoins(405, -1);
    obstacle("boulder", 664, 0);
    addCoins(644, 1);
    obstacle("log", 872, 1);
    addCoins(827, 1, 84, 2);
    obstacle("log", 1350, 0);
    addCoins(1310, 0, 86, 2);
    obstacle("branch", 1830, -1);
    obstacle("boulder", 1830, 1);
    addCoins(1765, -1, 24);
    addCoins(1875, 0, 28);
  } else {
    const side = index % 2 === 0 ? 1 : -1;
    addCoins(229, side);
    if (!encounter) {
      obstacle("boulder", 520, 0);
      obstacle(index % 2 === 0 ? "branch" : "log", 520, -side);
      addCoins(485, side);
      addCoins(740, -side);
    }
    const choke = sections.at(-4);
    const nextWide = sections.at(-3);
    const at = choke.start + (choke.end - choke.start) * .52;
    obstacle(index % 3 === 1 ? "branch" : "log", at, 0);
    addCoins(at - 32, 0, choke.kind === "single" ? 82 : 23, 2);
    obstacle("boulder", nextWide.start + 270, side);
    addCoins(nextWide.start + 240, -side);
  }
  const descent = sections.at(-2);
  addCoins(descent.start + 82, 0, 21, Math.floor((descent.end - descent.start - 99) / 62));
  addCoins(length - 565, 0, 28);
}

globalThis.DuskTrail = { makeSections, setupTrail, sectionIndex, trailHeight, LANE_GAP };
