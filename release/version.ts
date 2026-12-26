const number = "(0|[1-9][0-9]*)";
const part = `(${number}|[0-9]*[a-zA-Z-][a-zA-Z0-9-]*)`;
const semver = new RegExp(String.raw`^${number}\.${number}\.${number}(-${part}(\.${part})*)?$`);

// The same version has to work as both an npm version and an OCI image tag.
export function releaseVersion(tag: string, runId: string | undefined): string {
  const version = tag.replace(/^v/, "");
  if (version.length <= 128 && semver.test(version)) return version;
  if (!runId || !/^\d+$/.test(runId)) throw new Error("Expected a numeric GitHub run ID");
  return `0.0.0-tag.${runId}`;
}
