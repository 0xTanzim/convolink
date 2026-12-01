import type { BrowserBinding, BrowserId, ConvoProjectConfigV2 } from "../ports/config.port.js";
import type { PlatformId } from "../ports/platform.port.js";
import type { LiveTargetCandidate } from "../ports/transport-registry.port.js";
import { normalizeBrowserName } from "../env/browser-name.js";

export interface DiskProfileHint {
  readonly browser: string;
  readonly profileId: string;
  readonly name: string;
  readonly email: string;
  readonly userDataDir: string;
}

export interface RankedAuthCandidate {
  readonly index: number;
  readonly browserId: BrowserId;
  readonly transport: BrowserBinding["transport"];
  readonly clientId?: string;
  readonly profileId?: string;
  readonly profilePath?: string;
  readonly profileLabel: string;
  readonly endpoint: string;
  readonly isRunning: boolean;
  readonly authenticatedPlatforms: readonly PlatformId[];
  readonly authenticatedCount: number;
}

const PLATFORMS: readonly PlatformId[] = ["chatgpt", "claude", "deepseek", "gemini"];

/**
 * Ranks live connected browsers/profiles and disk profiles by actual
 * authenticated AI platform readiness, enabling 1-shot `convo init` / `convo use`.
 */
export class AuthMatrixService {
  public rankCandidates(
    liveCandidates: readonly LiveTargetCandidate[],
    diskProfiles: readonly DiskProfileHint[],
  ): RankedAuthCandidate[] {
    const scored: Omit<RankedAuthCandidate, "index">[] = [];

    for (const live of liveCandidates) {
      const authPlatforms = PLATFORMS.filter((p) => live.authState[p] === "authenticated");
      scored.push({
        browserId: live.browserId,
        transport: live.transport,
        ...(live.clientId ? { clientId: live.clientId } : {}),
        ...(live.profileId ? { profileId: live.profileId } : {}),
        ...(live.profilePath ? { profilePath: live.profilePath } : {}),
        profileLabel: live.profileLabel,
        endpoint: live.endpoint,
        isRunning: live.isRunning,
        authenticatedPlatforms: authPlatforms,
        authenticatedCount: authPlatforms.length,
      });
    }

    for (const disk of diskProfiles) {
      const norm = normalizeBrowserName(disk.browser);
      const browserId = (norm.id === "auto" || norm.id === "companion" ? "chrome" : norm.id) as BrowserId;
      const alreadyLive = scored.some(
        (c) => c.browserId === browserId && (c.profilePath === disk.userDataDir || c.profileId === disk.profileId),
      );
      if (alreadyLive) continue;
      const baseLabel = disk.email ? `${disk.name} <${disk.email}>` : disk.name;
      const duplicateBase = diskProfiles.some(
        (other) =>
          other !== disk &&
          normalizeBrowserName(other.browser).id === norm.id &&
          (other.email ? `${other.name} <${other.email}>` : other.name) === baseLabel,
      );
      const label = duplicateBase ? `${baseLabel} · ${disk.profileId}` : baseLabel;
      scored.push({
        browserId,
        transport: norm.transport,
        profileId: disk.profileId,
        profilePath: disk.userDataDir,
        profileLabel: label,
        endpoint: `http://127.0.0.1:${norm.defaultPort}`,
        isRunning: false,
        authenticatedPlatforms: [],
        authenticatedCount: 0,
      });
    }

    scored.sort((a, b) => {
      if (b.authenticatedCount !== a.authenticatedCount) return b.authenticatedCount - a.authenticatedCount;
      if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
      return a.browserId.localeCompare(b.browserId);
    });

    return scored.map((item, idx) => ({ ...item, index: idx + 1 }));
  }

  public toBinding(candidate: RankedAuthCandidate): BrowserBinding {
    return {
      browserId: candidate.browserId,
      transport: candidate.transport,
      ...(candidate.clientId ? { clientId: candidate.clientId } : {}),
      ...(candidate.profileId ? { profileId: candidate.profileId } : {}),
      ...(candidate.profilePath ? { profilePath: candidate.profilePath } : {}),
      profileLabel: candidate.profileLabel,
    };
  }

  public buildProjectConfig(
    primary: RankedAuthCandidate,
    perPlatform?: Partial<Record<PlatformId, RankedAuthCandidate>>,
  ): ConvoProjectConfigV2 {
    const platforms: Partial<Record<PlatformId, BrowserBinding>> = {};
    if (perPlatform) {
      for (const [platform, candidate] of Object.entries(perPlatform)) {
        if (candidate) platforms[platform as PlatformId] = this.toBinding(candidate);
      }
    }
    return {
      version: 2,
      default: this.toBinding(primary),
      ...(Object.keys(platforms).length > 0 ? { platforms } : {}),
    };
  }
}
