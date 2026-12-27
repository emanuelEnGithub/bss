import { register as registerReading } from "../features/reading/index.ts";

/** Única lista de features de la app. Una línea por feature. */
export function registerModules(): void {
  registerReading();
}
