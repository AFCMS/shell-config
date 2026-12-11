import { runCommand } from "../command.ts";
import { which } from "../linux/utils/which.ts";
import type { AppConfigurator } from "./types.ts";

const flatpakId = "app.devsuite.Ptyxis";
const captureOutput = { stdout: "pipe", stderr: "pipe" } as const;

// Gio distinguishes an explicitly saved default from an unset key. Running it in
// the app's environment also lets GLib choose the right settings backend.
const configureFont = `
const { Gio } = imports.gi;

function configure(font) {
  const schema = Gio.SettingsSchemaSource.get_default()?.lookup("org.gnome.Ptyxis", true);
  const keys = ["font-name", "use-system-font"];
  if (!schema || !keys.every(key => schema.has_key(key))) return;

  const settings = new Gio.Settings({ settings_schema: schema });
  const untouched = keys.every(key =>
    settings.is_writable(key) &&
    settings.get_user_value(key) === null &&
    settings.get_value(key).equal(schema.get_key(key).get_default_value())
  );
  if (!untouched) return;

  settings.delay();
  if (!settings.set_string("font-name", font) || !settings.set_boolean("use-system-font", false)) {
    settings.revert();
    throw new Error("Could not set both font preferences.");
  }
  settings.apply();
  Gio.Settings.sync();

  if (settings.get_string("font-name") !== font || settings.get_boolean("use-system-font")) {
    throw new Error("Font preferences did not persist.");
  }
  print("configured");
}

configure(ARGV[0]);
`;

async function configureInstallation(
  command: string,
  args: readonly string[],
  name: string,
  font: string,
): Promise<void> {
  const result = await runCommand(command, [...args, "-c", configureFont, font], captureOutput);
  if (!result.success) {
    console.warn(
      `Could not configure ${name}: ${result.stderr.trim() || "GSettings helper failed."}`,
    );
  } else if (result.stdout.trim() === "configured") {
    console.log(`Configured ${name} to use ${font}.`);
  }
}

export const configurePtyxis: AppConfigurator = async ({ system, fonts }) => {
  if (system.os !== "linux" || !process.env.DBUS_SESSION_BUS_ADDRESS) return;

  const font = `${fonts.terminal} 10`;
  const gjs = await which("gjs");
  if (gjs) await configureInstallation(gjs, [], "Ptyxis", font);

  const flatpak = await which("flatpak");
  if (flatpak && (await runCommand(flatpak, ["info", flatpakId], captureOutput)).success) {
    await configureInstallation(
      flatpak,
      ["run", "--command=gjs", flatpakId],
      "Ptyxis (Flatpak)",
      font,
    );
  }
};
