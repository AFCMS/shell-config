import { configurePtyxis } from "./ptyxis.ts";
import type { AppConfigContext, AppConfigurator } from "./types.ts";
import { configureVSCode } from "./vscode.ts";
import { configureWindowsTerminal } from "./windows-terminal.ts";

// Register additional apps here; detection and settings formats belong to each app.
const configurators = [
  configureVSCode,
  configurePtyxis,
  configureWindowsTerminal,
] as const satisfies readonly AppConfigurator[];

export async function configureApps(context: AppConfigContext): Promise<void> {
  for (const configure of configurators) await configure(context);
}
