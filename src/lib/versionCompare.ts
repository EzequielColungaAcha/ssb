export function isRemoteVersionNewer(
  remoteVersion: string,
  currentVersion: string
): boolean {
  const parse = (value: string) =>
    value
      .trim()
      .replace(/^v/i, '')
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0);

  const remote = parse(remoteVersion);
  const current = parse(currentVersion);
  const length = Math.max(remote.length, current.length);
  for (let index = 0; index < length; index += 1) {
    const left = remote[index] ?? 0;
    const right = current[index] ?? 0;
    if (left > right) return true;
    if (left < right) return false;
  }
  return false;
}
