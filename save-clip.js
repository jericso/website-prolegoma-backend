const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

// MediaMTX playback server. It only listens on localhost, so the backend must
// run on the same machine.
const PLAYBACK_URL = process.env.PLAYBACK_URL || 'http://127.0.0.1:9996';
const FETCH_TIMEOUT_MS = 2 * 60 * 1000;

const clipFileName = ({ start, streamPath }) =>
  `${streamPath}_${start.toISOString().replace(/[:.]/g, '-')}.mp4`;

const playbackError = async (response) => {
  const body = await response.text().catch(() => '');
  const error = new Error(
    `Playback server responded ${response.status}: ${body.slice(0, 200)}`
  );
  error.status = response.status;
  return error;
};

// Fetches a clip from the playback server and streams it to destDir. The clip
// is written to a .part file and renamed once complete, so a file with the
// final name is never half-written. Returns the path of the saved clip.
// start is a Date and duration is in seconds.
const saveClip = async ({ start, duration, destDir, streamPath }) => {
  const params = new URLSearchParams({
    path: streamPath,
    start: start.toISOString(),
    duration: String(duration),
    format: 'mp4',
  });
  const response = await fetch(`${PLAYBACK_URL}/get?${params}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw await playbackError(response);
  }

  await fs.promises.mkdir(destDir, { recursive: true });
  const filePath = path.join(destDir, clipFileName({ start, streamPath }));
  const partPath = `${filePath}.${randomUUID()}.part`;

  try {
    await pipeline(
      Readable.fromWeb(response.body),
      fs.createWriteStream(partPath)
    );
    await fs.promises.rename(partPath, filePath);
  } catch (error) {
    await fs.promises.rm(partPath, { force: true });
    throw error;
  }

  return filePath;
};

// Returns the recorded time ranges for a path as [{ start, duration }], with
// start an ISO time and duration in seconds. Gaps are outages.
const listRecordings = async ({ streamPath }) => {
  const params = new URLSearchParams({ path: streamPath });
  const response = await fetch(`${PLAYBACK_URL}/list?${params}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (response.status === 404) {
    return [];
  }
  if (!response.ok) {
    throw await playbackError(response);
  }

  const recordings = await response.json();
  return (recordings ?? []).map(({ start, duration }) => ({ start, duration }));
};

module.exports = { saveClip, listRecordings, clipFileName };
