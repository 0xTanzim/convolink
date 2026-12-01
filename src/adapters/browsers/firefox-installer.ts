import * as fs from "node:fs";
import * as path from "node:path";

export type FirefoxChannel = "firefox" | "firefox-beta" | "firefox-dev" | "firefox-nightly" | "firefox-esr" | "zen";

export interface FirefoxInstallOptions {
  readonly channel: FirefoxChannel;
  readonly profilePath: string;
  readonly xpiPath: string;
  readonly signed: boolean;
}

export interface FirefoxInstallResult {
  readonly ok: boolean;
  readonly installedPath?: string;
  readonly userJsUpdated?: boolean;
  readonly reason?: string;
}

const GECKO_ADDON_ID = "companion@convolink.local";
const UNSIGNED_PREF = 'user_pref("xpinstall.signatures.required", false);';
const CHANNELS_ALLOWING_UNSIGNED = new Set<FirefoxChannel>(["firefox-dev", "firefox-nightly", "firefox-esr"]);

/**
 * Installs ConvoLink Companion persistently into Gecko profiles.
 * Unsigned `.xpi` sideloading is restricted to Developer Edition / Nightly / ESR;
 * standard Firefox Release & Beta enforce signatures and should use signed `.xpi`
 * or the `firefox-bidi` transport.
 */
export class FirefoxExtensionInstaller {
  public async installToProfile(options: FirefoxInstallOptions): Promise<FirefoxInstallResult> {
    if (!fs.existsSync(options.xpiPath)) {
      return { ok: false, reason: `Extension XPI not found at ${options.xpiPath}. Run \`bun run build:extension\` first.` };
    }
    if (!fs.existsSync(options.profilePath)) {
      return { ok: false, reason: `Profile directory does not exist: ${options.profilePath}` };
    }

    if (!options.signed && !CHANNELS_ALLOWING_UNSIGNED.has(options.channel)) {
      return {
        ok: false,
        reason:
          `${options.channel} enforces extension signatures and ignores xpinstall.signatures.required=false. ` +
          `Use \`--transport firefox-bidi\` for persistent sessions without an extension, install an AMO-signed .xpi, or switch to Firefox Developer Edition.`,
      };
    }

    const extensionsDir = path.join(options.profilePath, "extensions");
    await fs.promises.mkdir(extensionsDir, { recursive: true });
    const destPath = path.join(extensionsDir, `${GECKO_ADDON_ID}.xpi`);
    await fs.promises.copyFile(options.xpiPath, destPath);

    let userJsUpdated = false;
    if (!options.signed) {
      const userJsPath = path.join(options.profilePath, "user.js");
      const existing = await fs.promises.readFile(userJsPath, "utf8").catch(() => "");
      if (!existing.includes("xpinstall.signatures.required")) {
        const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
        await fs.promises.writeFile(userJsPath, `${existing}${prefix}${UNSIGNED_PREF}\n`, "utf8");
        userJsUpdated = true;
      }
    }

    return { ok: true, installedPath: destPath, userJsUpdated };
  }
}
