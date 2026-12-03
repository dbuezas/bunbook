import { describe, expect, test } from "bun:test";
import { bunSpawnArgs, exeFromShim, findBun } from "./findBun";

// npm's cmd-shim output for `npm install -g bun` (trimmed).
const NPM_CMD_SHIM = `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0
"%dp0%\\node_modules\\bun\\bin\\bun.exe"   %*
`;

const NPM_PREFIX = "C:\\Users\\eric\\AppData\\Roaming\\npm";
const NPM_EXE = `${NPM_PREFIX}\\node_modules\\bun\\bin\\bun.exe`;

function fakeFs(files: Record<string, string>) {
  return {
    isFile: (p: string) => p in files,
    readFile: (p: string) => {
      if (!(p in files)) throw new Error("ENOENT");
      return files[p];
    },
  };
}

describe("findBun", () => {
  test("macOS/Linux: plain 'bun', PATH lookup left to spawn", () => {
    for (const platform of ["darwin", "linux"] as const) {
      expect(findBun({ platform, env: { PATH: "/usr/bin" } })).toEqual({
        command: "bun",
        shell: false,
      });
    }
  });

  test("Windows: bun.exe in PATH wins", () => {
    const exe = "C:\\Users\\eric\\.bun\\bin\\bun.exe";
    const fs = fakeFs({ [exe]: "", [`${NPM_PREFIX}\\bun.cmd`]: NPM_CMD_SHIM });
    const result = findBun({
      platform: "win32",
      env: { Path: `${NPM_PREFIX};C:\\Users\\eric\\.bun\\bin` },
      ...fs,
    });
    expect(result).toEqual({ command: exe, shell: false });
  });

  test("Windows: npm install -g bun resolves the shim to bun.exe (issue #1)", () => {
    const fs = fakeFs({
      [`${NPM_PREFIX}\\bun`]: "#!/bin/sh",
      [`${NPM_PREFIX}\\bun.cmd`]: NPM_CMD_SHIM,
      [`${NPM_PREFIX}\\bun.ps1`]: "",
      [NPM_EXE]: "",
    });
    const result = findBun({
      platform: "win32",
      env: { Path: `C:\\Windows\\system32;"${NPM_PREFIX}"` },
      ...fs,
    });
    expect(result).toEqual({ command: NPM_EXE, shell: false });
  });

  test("Windows: only bun.ps1 next to npm's node_modules", () => {
    const fs = fakeFs({ [`${NPM_PREFIX}\\bun.ps1`]: "", [NPM_EXE]: "" });
    const result = findBun({ platform: "win32", env: { PATH: NPM_PREFIX }, ...fs });
    expect(result).toEqual({ command: NPM_EXE, shell: false });
  });

  test("Windows: unknown .cmd shim falls back to running it through a shell", () => {
    const shim = "C:\\tools\\bun.cmd";
    const fs = fakeFs({ [shim]: "@echo off\r\nsomething-else %*\r\n" });
    const result = findBun({ platform: "win32", env: { PATH: "C:\\tools" }, ...fs });
    expect(result).toEqual({ command: shim, shell: true });
  });

  test("Windows: nothing found keeps 'bun' so the 'not installed' prompt still shows", () => {
    const result = findBun({ platform: "win32", env: { PATH: "C:\\x" }, ...fakeFs({}) });
    expect(result).toEqual({ command: "bun", shell: false });
  });
});

describe("exeFromShim", () => {
  test("reads the exe path from an npm cmd shim", () => {
    const shim = `${NPM_PREFIX}\\bun.cmd`;
    expect(exeFromShim(shim, () => NPM_CMD_SHIM)).toBe(NPM_EXE);
  });

  test("returns null when the shim has no exe", () => {
    expect(exeFromShim("C:\\a\\bun.cmd", () => "@echo off")).toBeNull();
  });
});

describe("bunSpawnArgs", () => {
  test("quotes paths with spaces only when a shell is used", () => {
    const shim = "C:\\Program Files\\x\\bun.cmd";
    const fs = fakeFs({ [shim]: "@echo off" });
    const worker = "C:\\Users\\Eric Leung\\.vscode\\out\\worker.ts";
    expect(
      bunSpawnArgs(["run", worker], { platform: "win32", env: { PATH: "C:\\Program Files\\x" }, ...fs })
    ).toEqual({
      command: `"${shim}"`,
      args: ["run", `"${worker}"`],
      shell: true,
    });
    expect(bunSpawnArgs(["run", worker], { platform: "linux" })).toEqual({
      command: "bun",
      args: ["run", worker],
      shell: false,
    });
  });
});
