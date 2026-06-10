export interface DashboardVisualDesign {
  readonly aesthetic: string;
  readonly fontStack: readonly string[];
  readonly usesMarketingHero: boolean;
  readonly usesGsapDependency: boolean;
  readonly motion: readonly string[];
  readonly surfaces: readonly string[];
  readonly dashboardMode: string;
  readonly archetype: {
    readonly vibe: string;
    readonly layout: string;
  };
  readonly doubleBezel: {
    readonly method: string;
    readonly surfaces: readonly string[];
  };
  readonly motionCurve: string;
  readonly scrollPanelBlur: boolean;
  readonly operationalDensity: string;
  readonly bannedFontFamilies: readonly string[];
  readonly contrast: {
    readonly primaryButton: string;
    readonly secondaryButton: string;
  };
}

export function dashboardVisualDesign(): DashboardVisualDesign {
  return {
    aesthetic: "dark agent control room",
    fontStack: ["Geist", "Cabinet Grotesk", "system-ui"],
    usesMarketingHero: false,
    usesGsapDependency: false,
    motion: ["restrained hover lift", "focus glow", "soft surface reveal"],
    surfaces: ["toolbar", "board columns", "task cards", "detail panel", "settings drawer"],
    dashboardMode: "dense operational dashboard",
    archetype: {
      vibe: "AI agent command center",
      layout: "dark tactical board with luminous status rails"
    },
    doubleBezel: {
      method: "outer rim plus inset core",
      surfaces: ["toolbar", "quick create", "board columns", "task cards", "detail panel", "run cards", "settings drawer"]
    },
    motionCurve: "cubic-bezier(0.32, 0.72, 0, 1)",
    scrollPanelBlur: false,
    operationalDensity: "compact board-first",
    bannedFontFamilies: ["Inter", "Roboto", "Arial", "Open Sans", "Helvetica"],
    contrast: {
      primaryButton: "dark surface with light text",
      secondaryButton: "dark raised surface with cyan text"
    }
  };
}
