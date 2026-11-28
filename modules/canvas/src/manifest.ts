export const canvasManifest = {
  id: "canvas",
  name: "Agent Canvas",
  version: "0.1.0",
  dependsOn: ["sigma", "agents"],
  tables: ["canvas_layouts", "flow_templates"],
  emits: [],
  consumes: [],
  aiPurposes: [],
} as const;
