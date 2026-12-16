import type { CommandRoster } from "../../src/components/command-roster";

export const roster: CommandRoster = {
  commands: ["Tern", "Finch", "Plover", "Wren", "Gull", "Heron", "Swift"].map((name, index) => ({
    id: name.toLowerCase(),
    name,
    shortLabel: name,
    colorIndex: index % 4,
    isOwnShip: index === 0,
    group: "Fictional",
  })),
  source: "synthetic",
  version: "1",
  provenance: "Synthetic fixture",
  assignmentEnabled: false,
};
