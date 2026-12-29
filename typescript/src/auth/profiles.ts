import * as fs from 'fs';
import * as path from 'path';
import { HOME_DIR } from '../env.js';

export interface AuthProfile {
  id: string;
  provider: string;
  type: 'api-key' | 'oauth' | 'device-code';
  token?: string;
  refreshToken?: string;
  expiresAt?: number;
  default?: boolean;
  createdAt: string;
}

export class AuthProfileStore {
  private profilesPath: string;
  private profiles: AuthProfile[] = [];

  constructor() {
    this.profilesPath = path.join(HOME_DIR, 'auth-profiles.json');
    this.ensureConfigDir();
    this.load();
  }

  private ensureConfigDir(): void {
    const configDir = path.dirname(this.profilesPath);
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }
  }

  add(profile: Omit<AuthProfile, 'createdAt'>): AuthProfile {
    this.load();
    const newProfile: AuthProfile = {
      ...profile,
      createdAt: new Date().toISOString(),
    };

    // If this is marked as default, unset other defaults for this provider
    if (newProfile.default) {
      this.profiles.forEach((p) => {
        if (p.provider === newProfile.provider) {
          p.default = false;
        }
      });
    }

    // If this is the first profile for this provider, make it default
    const existingForProvider = this.profiles.filter(
      (p) => p.provider === newProfile.provider
    );
    if (existingForProvider.length === 0) {
      newProfile.default = true;
    }

    this.profiles.push(newProfile);
    this.save();
    return newProfile;
  }

  get(provider: string, id?: string): AuthProfile | undefined {
    this.load();
    if (id) {
      return this.profiles.find((p) => p.provider === provider && p.id === id);
    }
    // Return default profile for provider
    return this.profiles.find((p) => p.provider === provider && p.default);
  }

  list(provider?: string): AuthProfile[] {
    this.load();
    if (provider) {
      return this.profiles.filter((p) => p.provider === provider);
    }
    return [...this.profiles];
  }

  setDefault(provider: string, id: string): boolean {
    this.load();
    const profile = this.profiles.find(
      (p) => p.provider === provider && p.id === id
    );
    if (!profile) {
      return false;
    }

    // Unset all defaults for this provider
    this.profiles.forEach((p) => {
      if (p.provider === provider) {
        p.default = false;
      }
    });

    // Set new default
    profile.default = true;
    this.save();
    return true;
  }

  remove(provider: string, id: string): boolean {
    this.load();
    const index = this.profiles.findIndex(
      (p) => p.provider === provider && p.id === id
    );
    if (index === -1) {
      return false;
    }

    const wasDefault = this.profiles[index].default;
    this.profiles.splice(index, 1);

    // If we removed the default, make the first remaining profile default
    if (wasDefault) {
      const remaining = this.profiles.filter((p) => p.provider === provider);
      if (remaining.length > 0) {
        remaining[0].default = true;
      }
    }

    this.save();
    return true;
  }

  /** Names the line of a sign-in, when GitHub has told whose it is. One line for each name, the newest; which one is the default stays. */
  nameByToken(provider: string, token: string, name: string): void {
    this.load();
    const mine = this.profiles.filter((p) => p.provider === provider && (p.token === token || p.id === name));
    if (!mine.some((p) => p.token === token)) return; // Removed or replaced meanwhile.
    const newest = mine[mine.length - 1]; // By place, not by date: a clock can be wrong, and new lines go last.
    newest.default = mine.some((p) => p.default);
    newest.id = name;
    this.profiles = this.profiles.filter((p) => p === newest || !mine.includes(p));
    this.save();
  }

  /** Before each use: `openrappter login` writes here too while a gateway runs. */
  load(): void {
    try {
      if (fs.existsSync(this.profilesPath)) {
        const data = fs.readFileSync(this.profilesPath, 'utf-8');
        this.profiles = JSON.parse(data);
      } else {
        this.profiles = [];
      }
    } catch (error) {
      console.error('Failed to load auth profiles:', error); // What was read before stays: a file half written is no empty one.
    }
  }

  save(): void {
    try {
      fs.writeFileSync(
        this.profilesPath,
        JSON.stringify(this.profiles, null, 2),
        { encoding: 'utf-8', mode: 0o600 }
      );
    } catch (error) {
      console.error('Failed to save auth profiles:', error);
    }
  }
}

/**
 * Fetch the GitHub username for a given access token.
 */
export async function fetchGitHubUsername(token: string): Promise<string | undefined> {
  try {
    const res = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(8000), // The sign-in is done; its name is not worth a long wait.
    });
    if (!res.ok) return undefined;
    const json = (await res.json()) as { login?: string };
    return json.login;
  } catch {
    return undefined;
  }
}
