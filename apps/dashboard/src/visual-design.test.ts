import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dashboardVisualDesign } from "./visual-design.js";

const testDir = dirname(fileURLToPath(import.meta.url));
const packageRoot = join(testDir, "../../..");
const dashboardCssFiles = ["styles.css", "visual-polish.css", "visual-materiality.css"] as const;

describe("dashboard visual design contract", () => {
  it("describes the dashboard-adapted gpt-taste visual contract", () => {
    const design = dashboardVisualDesign();

    expect(design.aesthetic).toBe("dark agent control room");
    expect(design.fontStack).toEqual(["Geist", "Cabinet Grotesk", "system-ui"]);
    expect(design.usesMarketingHero).toBe(false);
    expect(design.usesGsapDependency).toBe(false);
    expect(design.motion).toEqual(["restrained hover lift", "focus glow", "soft surface reveal"]);
    expect(design.surfaces).toEqual(["toolbar", "board columns", "task cards", "detail panel", "settings drawer"]);
    expect(design.contrast.primaryButton).toBe("dark surface with light text");
    expect(design.contrast.secondaryButton).toBe("dark raised surface with cyan text");
  });

  it("loads premium polish after base dashboard styles", () => {
    const mainSource = readFileSync(join(testDir, "main.tsx"), "utf8");

    expect(mainSource.indexOf('import "./styles.css";')).toBeGreaterThan(-1);
    expect(mainSource.indexOf('import "./visual-polish.css";')).toBeGreaterThan(mainSource.indexOf('import "./styles.css";'));
    expect(mainSource.indexOf('import "./visual-materiality.css";')).toBeGreaterThan(
      mainSource.indexOf('import "./visual-polish.css";')
    );
  });

  it("keeps visual polish within lint-safe CSS primitives", () => {
    const cssSource = readFileSync(join(testDir, "visual-polish.css"), "utf8");

    expect(cssSource).not.toMatch(/linear-gradient|radial-gradient|repeating-linear-gradient/);
    expect(cssSource).not.toMatch(/rgba\(0,\s*0,\s*0,\s*0\.[3-9]/);
  });

  it("keeps dashboard polish inside frontend design constraints", () => {
    const cssSource = readFileSync(join(testDir, "visual-polish.css"), "utf8");

    expect(cssSource).not.toMatch(/font-size:[^;]*vw/);
    expect(cssSource).not.toMatch(/letter-spacing:\s*-/);
    expect(cssSource).not.toMatch(/#eee5d4|#fffdf7|#f3efe5|#e8dfcf|#faf6ed/i);
  });

  it("describes the high-end dashboard materiality contract", () => {
    const design = dashboardVisualDesign();

    expect(design.dashboardMode).toBe("dense operational dashboard");
    expect(design.archetype).toEqual({
      vibe: "AI agent command center",
      layout: "dark tactical board with luminous status rails"
    });
    expect(design.doubleBezel.surfaces).toEqual([
      "toolbar",
      "quick create",
      "board columns",
      "task cards",
      "detail panel",
      "run cards",
      "settings drawer"
    ]);
    expect(design.doubleBezel.method).toBe("outer rim plus inset core");
    expect(design.motionCurve).toBe("cubic-bezier(0.32, 0.72, 0, 1)");
    expect(design.scrollPanelBlur).toBe(false);
    expect(design.operationalDensity).toBe("compact board-first");
    expect(design.bannedFontFamilies).toEqual(["Inter", "Roboto", "Arial", "Open Sans", "Helvetica"]);
  });

  it("rejects the previous light sage palette for the dark control-room direction", () => {
    const dashboardCssSource = dashboardCssFiles.map((file) => readFileSync(join(testDir, file), "utf8")).join("\n");

    expect(dashboardCssSource).toMatch(/--ck-command-bg:\s*#05070a/);
    expect(dashboardCssSource).toMatch(/--ck-agent-cyan:\s*#8ee8ff/);
    expect(dashboardCssSource).toMatch(/--ck-agent-green:\s*#7df9c4/);
    expect(dashboardCssSource).not.toMatch(/#e7ece8|#f8fbf7|#cad6cc|soft structuralism|porcelain|sage/i);
  });

  it("rejects high-end design anti-patterns in dashboard CSS", () => {
    const dashboardCssSource = dashboardCssFiles.map((file) => readFileSync(join(testDir, file), "utf8")).join("\n");
    const rootManifest = readFileSync(join(packageRoot, "package.json"), "utf8");
    const dashboardManifest = readFileSync(join(packageRoot, "apps/dashboard/package.json"), "utf8");

    expect(dashboardCssSource).not.toMatch(/\b(Inter|Roboto|Arial|Open Sans|Helvetica)\b/);
    expect(dashboardCssSource).not.toMatch(/backdrop-filter/);
    expect(dashboardCssSource).not.toMatch(/transition:[^;]*(?:linear|ease-in-out|\bease\b)/);
    expect(dashboardCssSource).not.toMatch(/font-size:[^;]*vw/);
    expect(dashboardCssSource).not.toMatch(/letter-spacing:\s*-/);
    expect(dashboardCssSource).not.toMatch(/orb|bokeh/i);
    expect(`${rootManifest}\n${dashboardManifest}`).not.toMatch(/gsap|framer-motion|@react-spring|motion\/react|tailwind|shadcn/i);
  });

  it("keeps material bezels scoped and card radii inside dashboard rules", () => {
    const materialCssSource = readFileSync(join(testDir, "visual-materiality.css"), "utf8");

    expect(materialCssSource).toMatch(/\.quick-create,[\s\n]*\.settings-panel\s*\{[^}]*position:\s*relative/);
    expect(materialCssSource).not.toMatch(
      /\.board-toolbar\s*\{[^}]*border-radius:\s*(?:9|1[0-9]|[2-9][0-9])px/
    );
    expect(materialCssSource).not.toMatch(
      /\.board-column\s*\{[^}]*border-radius:\s*(?:9|1[0-9]|[2-9][0-9])px/
    );
    expect(materialCssSource).not.toMatch(
      /\.detail-panel\s*\{[^}]*border-radius:\s*(?:9|1[0-9]|[2-9][0-9])px/
    );
    expect(materialCssSource).not.toMatch(
      /\.empty-column\s*\{[^}]*border-radius:\s*(?:9|1[0-9]|[2-9][0-9])px/
    );
    expect(materialCssSource).not.toMatch(
      /\.task-card,[\s\n]*\.run-card,[\s\n]*\.spec-box,[\s\n]*\.workspace-row\s*\{[^}]*border-radius:\s*(?:9|1[0-9]|[2-9][0-9])px/
    );
  });

  it("keeps board and detail surfaces viewport-stable with internal scrolling", () => {
    const cssSource = readFileSync(join(testDir, "styles.css"), "utf8");

    expect(cssSource).toMatch(/\.board-grid\s*\{[^}]*height:\s*clamp\(360px,\s*58dvh,\s*620px\)/);
    expect(cssSource).toMatch(/\.board-grid\s*\{[^}]*min-height:\s*0/);
    expect(cssSource).toMatch(/\.board-grid\s*\{[^}]*overflow-y:\s*hidden/);
    expect(cssSource).toMatch(/\.board-column\s*\{[^}]*height:\s*100%/);
    expect(cssSource).toMatch(/\.board-column\s*\{[^}]*display:\s*grid/);
    expect(cssSource).toMatch(/\.card-list\s*\{[^}]*overflow-y:\s*auto/);
    expect(cssSource).toMatch(/\.card-list\s*\{[^}]*overflow-x:\s*hidden/);
    expect(cssSource).toMatch(/\.card-list\s*\{[^}]*align-content:\s*start/);
    expect(cssSource).toMatch(/\.card-list\s*\{[^}]*grid-auto-rows:\s*max-content/);
    expect(cssSource).toMatch(/\.card-list\s*\{[^}]*overscroll-behavior:\s*contain/);
    expect(cssSource).toMatch(/\.card-list\s*\{[^}]*scrollbar-gutter:\s*stable/);
    expect(cssSource).toMatch(/\.task-card\s*\{[^}]*align-self:\s*start/);
    expect(cssSource).toMatch(/\.task-card\s*\{[^}]*max-width:\s*100%/);
    expect(cssSource).toMatch(/\.card-open\s*\{[^}]*max-width:\s*100%/);
    expect(cssSource).toMatch(/\.detail-panel\s*\{[^}]*height:\s*clamp\(320px,\s*48dvh,\s*560px\)/);
    expect(cssSource).toMatch(/\.detail-panel\s*\{[^}]*min-height:\s*0/);
    expect(cssSource).toMatch(/\.detail-stack\s*\{[^}]*overflow-y:\s*auto/);
    expect(cssSource).toMatch(/grid-template-rows:\s*auto auto auto auto minmax\(0,\s*1fr\)/);
    expect(cssSource).not.toMatch(/min-height:\s*620px|min-height:\s*260px|--ck-board-height/);
  });

  it("gives the desktop card detail panel a wider workspace and lets the board reclaim space when hidden", () => {
    const cssSource = readFileSync(join(testDir, "styles.css"), "utf8");

    expect(cssSource).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s*minmax\(520px,\s*42vw\)/);
    expect(cssSource).toMatch(/\.app-shell\.detail-hidden\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(cssSource).toMatch(/\.app-shell\.detail-hidden\s*\{[^}]*grid-template-areas:\s*"top"[\s\n]*"toolbar"[\s\n]*"create"[\s\n]*"settings"[\s\n]*"board"/);
    expect(cssSource).toMatch(/\.detail-panel-header\s*\{[^}]*display:\s*flex/);
  });

  it("names card list scroll regions for keyboard users", () => {
    const appSource = readFileSync(join(testDir, "App.tsx"), "utf8");

    expect(appSource).toMatch(/className="card-list"/);
    expect(appSource).toMatch(/role="region"/);
    expect(appSource).toMatch(/tabIndex=\{0\}/);
    expect(appSource).toMatch(/aria-label=\{`\$\{column\.label\} cards`\}/);
  });

  it("requires the stable layout smoke to prove lane counts, mobile stability, and detail scrolling", () => {
    const smokeSource = readFileSync(join(packageRoot, "scripts/dashboard-stable-layout-smoke.mjs"), "utf8");

    expect(smokeSource).toMatch(/createTask as createCoreTask/);
    expect(smokeSource).toMatch(/status:\s*"triage"/);
    expect(smokeSource).toMatch(/status:\s*"todo"/);
    expect(smokeSource).toMatch(/emptyMobile/);
    expect(smokeSource).toMatch(/fullMobile/);
    expect(smokeSource).toMatch(/mobileStable\s*=\s*stableBox\(emptyMobile\.board,\s*fullMobile\.board\)/);
    expect(smokeSource).toMatch(/laneCounts/);
    expect(smokeSource).toMatch(/detailStackScrollable/);
    expect(smokeSource).toMatch(/detailStackScrolled/);
  });
});
