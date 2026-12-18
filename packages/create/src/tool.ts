import { spawnSync, type SpawnSyncOptions, type SpawnSyncReturns } from 'node:child_process'

/**
 * How to start a package manager or one of its runners.
 *
 * On Windows `npm` and `npx` are `npm.cmd` and `npx.cmd`, batch files a
 * spawn without a shell does not find - and since Node 20.12.2 refuses to run
 * even by their full name (CVE-2024-27980). So every install on Windows
 * "did not install", with the files written and nothing said about why. They
 * go through the shell there, which finds the `.cmd`. A shell reads the
 * arguments too, so each has to be one it passes on as it is: the scaffold's
 * own words, never a path or a name someone typed.
 *
 * `bun` and `bunx` are real executables on every platform, and so is `git`,
 * so they are spawned as they always were.
 */
export function toolSpawn(
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[]; shell: boolean } {
  if (platform !== 'win32' || !/^np[mx]$/.test(command)) return { command, args: [...args], shell: false }

  const unsafe = args.find((arg) => !/^[\w@./:=-]+$/.test(arg))

  if (unsafe !== undefined)
    throw new Error(
      `${command} is run through the shell on Windows, and ${JSON.stringify(unsafe)} is not an argument it passes on as written.`,
    )

  return { command, args: [...args], shell: true }
}

/** spawnSync, with a package manager started the way its platform needs - see toolSpawn. */
export function runTool(
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions,
): SpawnSyncReturns<string | Buffer> {
  const how = toolSpawn(command, args)

  return spawnSync(how.command, how.args, { ...options, shell: how.shell })
}
