import * as fs from "fs";
import * as path from "path";

/** How to start Bun: the file to spawn, and whether it needs a shell. */
export interface BunCommand {
  command: string;
  /** True only for a Windows .cmd/.bat shim that could not be resolved to bun.exe. */
  shell: boolean;
}

export interface FindBunOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Returns true if the path is an existing file. */
  isFile?: (p: string) => boolean;
  readFile?: (p: string) => string;
}

function defaultIsFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function getEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  // Windows env var names are case-insensitive ("Path" vs "PATH").
  if (env[name] !== undefined) return env[name];
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
  return key ? env[key] : undefined;
}

/**
 * Finds the real Bun executable for spawn().
 *
 * On macOS/Linux this is just "bun" (spawn searches PATH itself).
 *
 * On Windows, spawn("bun") without a shell only finds bun.exe. When Bun was
 * installed with `npm install -g bun`, PATH holds npm shims (bun.cmd, bun.ps1,
 * bun) instead, and spawn fails with ENOENT. So PATH is searched here: a bun.exe
 * wins; for an npm shim, the bun.exe it points to is used; as a last resort the
 * .cmd shim is run through a shell.
 */
export function findBun(options: FindBunOptions = {}): BunCommand {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") return { command: "bun", shell: false };

  const env = options.env ?? process.env;
  const isFile = options.isFile ?? defaultIsFile;
  const readFile = options.readFile ?? ((p: string) => fs.readFileSync(p, "utf8"));
  const join = path.win32.join;

  const dirs = (getEnv(env, "PATH") ?? "")
    .split(";")
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);

  // Pass 1: a real bun.exe anywhere in PATH (official installer, scoop, ...).
  for (const dir of dirs) {
    const exe = join(dir, "bun.exe");
    if (isFile(exe)) return { command: exe, shell: false };
  }

  // Pass 2: an npm shim. Use the bun.exe it starts.
  for (const dir of dirs) {
    const shims = ["bun.cmd", "bun.bat"].map((n) => join(dir, n)).filter(isFile);
    if (shims.length === 0 && !isFile(join(dir, "bun.ps1"))) continue;

    for (const shim of shims) {
      const target = exeFromShim(shim, readFile);
      if (target && isFile(target)) return { command: target, shell: false };
    }

    // npm's global layout: <prefix>/bun.cmd -> <prefix>/node_modules/bun/bin/bun.exe
    const npmExe = join(dir, "node_modules", "bun", "bin", "bun.exe");
    if (isFile(npmExe)) return { command: npmExe, shell: false };

    if (shims.length > 0) return { command: shims[0], shell: true };
  }

  return { command: "bun", shell: false };
}

/** Reads an npm .cmd shim and returns the absolute path of the .exe it runs. */
export function exeFromShim(
  shimPath: string,
  readFile: (p: string) => string
): string | null {
  let text: string;
  try {
    text = readFile(shimPath);
  } catch {
    return null;
  }
  // cmd-shim writes e.g.: "%dp0%\node_modules\bun\bin\bun.exe"   %*
  const match = text.match(/"%~?dp0%?\\([^"]+?\.exe)"/i);
  if (!match) return null;
  return path.win32.join(path.win32.dirname(shimPath), match[1]);
}

/** Quotes an argument for cmd.exe, used only when spawning a .cmd shim with shell: true. */
export function quoteForCmd(arg: string): string {
  return /[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

/** Command and args for spawn(), ready for both the shim and the direct case. */
export function bunSpawnArgs(
  args: string[],
  options: FindBunOptions = {}
): { command: string; args: string[]; shell: boolean } {
  const bun = findBun(options);
  if (!bun.shell) return { command: bun.command, args, shell: false };
  return {
    command: quoteForCmd(bun.command),
    args: args.map(quoteForCmd),
    shell: true,
  };
}
