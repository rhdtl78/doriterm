/**
 * What the page needs to tell a file already on this computer from one it must send (#3224): where a dropped or pasted
 * file is on disk, and which hc core runs here, so a terminal of that same core is handed the path instead of bytes.
 */
export const LocalFilesChannel = {
  core: "doriface:local-core",
} as const;
