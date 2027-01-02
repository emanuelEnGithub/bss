import { register as registerSearch } from "../features/search/index.ts";
import { register as registerTools } from "../features/tools/index.ts";
import { register as registerNotebooks } from "../features/notebooks/index.ts";
import { register as registerHome } from "../features/home/index.ts";
import { register as registerStats } from "../features/stats/index.ts";
import { register as registerSettings } from "../features/settings/index.ts";
import { register as registerReading } from "../features/reading/index.ts";
import { register as registerHighlights } from "../features/highlights/index.ts";
import { register as registerPlans } from "../features/plans/index.ts";
import { register as registerDictionary } from "../features/dictionary/index.ts";
import { register as registerResources } from "../features/resources/index.ts";

/** Única lista de features de la app. Una línea por feature. */
export function registerModules(): void {
  registerSearch();
  registerTools();
  registerNotebooks();
  registerHome();
  registerStats();
  registerSettings();
  registerReading();
  registerHighlights();
  registerPlans();
  registerDictionary();
  registerResources();
}
