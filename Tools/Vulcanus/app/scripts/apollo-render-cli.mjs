#!/usr/bin/env node
/** Runs Apollo importScore / renderCue in an isolated process so WASM stdout stays off MCP stdio. */
import { pathToFileURL } from 'node:url';

const input = JSON.parse(process.env.APOLLO_MCP_INPUT);
const apollo = await import(pathToFileURL(input.apolloDist).href);
if (input.midiPath) {
  await apollo.importScore({
    project: input.project,
    cueId: input.cueId,
    midiPath: input.midiPath,
    soundFont: input.soundFont,
    ...(input.tracks ? { tracks: input.tracks } : {}),
  });
} else {
  await apollo.renderCue(input.project, input.cueId);
}
const paths = apollo.cuePaths(input.project, input.cueId);
process.stderr.write(`APOLLO_PATHS=${JSON.stringify(paths)}\n`);
