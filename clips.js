const fs = require('fs');
const path = require('path');
const express = require('express');
const ClipRequest = require('./models/clip-requests');
const { saveClip, listRecordings, clipFileName } = require('./save-clip');

const CAMERAS = ['aldrich-north'];
const CLIP_SECONDS = 600;
// Keep this at least one hour less than MediaMTX's recordDeleteAfter.
const MAX_AGE_HOURS = Number(process.env.MAX_AGE_HOURS) || 48;

const CACHE_DIR =
  process.env.CLIP_CACHE_DIR || '/mnt/volume_nyc1_01/video_storage/export';
const CACHE_MAX_AGE_MS = 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
// The cache shares a volume with the recordings and this API is public, so cap
// its size; otherwise requests for many different times could fill the disk
// and stop recording. A clip is roughly 75 MB.
const CACHE_MAX_BYTES =
  Number(process.env.CLIP_CACHE_MAX_BYTES) || 3 * 1024 ** 3;
const MAX_CONCURRENT_FETCHES = 3;

// The zone is required: without one, the time would be read in the server's zone.
const ISO_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

const httpError = (status, message) =>
  Object.assign(new Error(message), { status, expose: true });

const validateCamera = (camera) => {
  if (!CAMERAS.includes(camera)) {
    throw httpError(400, 'Unknown camera');
  }
  return camera;
};

const validateStart = (value) => {
  if (typeof value !== 'string' || !ISO_TIME.test(value)) {
    throw httpError(400, 'Start must be an ISO time with a time zone');
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw httpError(400, 'Invalid start time');
  }

  const now = Date.now();
  if (ms < now - MAX_AGE_HOURS * 60 * 60 * 1000) {
    throw httpError(
      400,
      `Video is only available from the previous ${MAX_AGE_HOURS} hours`
    );
  }
  if (ms + CLIP_SECONDS * 1000 > now) {
    throw httpError(
      400,
      `Start time must be at least ${CLIP_SECONDS / 60} minutes ago`
    );
  }

  // Whole seconds, so nearly identical requests share a cached clip.
  return new Date(Math.floor(ms / 1000) * 1000);
};

// The names saveClip() gives its files, and their unfinished .part files.
const CACHE_FILE = new RegExp(
  `^(${CAMERAS.join('|')})_` +
    String.raw`\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.mp4(\.[0-9a-f-]{36}\.part)?$`
);

const listCache = async () => {
  let names;
  try {
    names = await fs.promises.readdir(CACHE_DIR);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }

  // Only files this module creates, in case the folder holds anything else.
  const ours = names.filter((name) => CACHE_FILE.test(name));
  const files = await Promise.all(
    ours.map(async (name) => {
      const filePath = path.join(CACHE_DIR, name);
      const stats = await fs.promises.stat(filePath).catch(() => null);
      return stats && { filePath, mtimeMs: stats.mtimeMs, size: stats.size };
    })
  );
  return files.filter(Boolean);
};

const removeFile = ({ filePath }) => fs.promises.rm(filePath, { force: true });

// Deletes expired clips, and .part files left by a crash.
const removeExpired = async () => {
  const cutoff = Date.now() - CACHE_MAX_AGE_MS;
  const files = await listCache();
  await Promise.all(files.filter((f) => f.mtimeMs < cutoff).map(removeFile));
};

// Deletes the oldest clips until the cache is under its size cap.
const enforceSizeCap = async () => {
  const files = await listCache();
  let total = files.reduce((sum, file) => sum + file.size, 0);
  const oldestFirst = files
    .filter((file) => file.filePath.endsWith('.mp4'))
    .sort((a, b) => a.mtimeMs - b.mtimeMs);

  for (const file of oldestFirst) {
    if (total <= CACHE_MAX_BYTES) break;
    await removeFile(file);
    total -= file.size;
  }
};

const fetchClip = async ({ camera, start }) => {
  try {
    await enforceSizeCap();
    await saveClip({
      start,
      duration: CLIP_SECONDS,
      destDir: CACHE_DIR,
      streamPath: camera,
    });
  } catch (error) {
    if (error.status === 404) {
      throw httpError(404, 'No recording for that time');
    }
    throw error;
  }
};

// Fetches in progress, so that concurrent requests for a clip share one fetch.
const inFlight = new Map();

// Makes sure the clip is in the cache and returns its file name.
const ensureClip = async ({ camera, start }) => {
  const fileName = clipFileName({ start, streamPath: camera });
  const cached = await fs.promises
    .access(path.join(CACHE_DIR, fileName))
    .then(() => true, () => false);
  if (cached) return fileName;

  // No await between the lookup and the set, so only one request can start it.
  let fetching = inFlight.get(fileName);
  if (!fetching) {
    if (inFlight.size >= MAX_CONCURRENT_FETCHES) {
      throw httpError(503, 'Too many clips are being prepared, try again soon');
    }
    fetching = fetchClip({ camera, start }).finally(() =>
      inFlight.delete(fileName)
    );
    inFlight.set(fileName, fetching);
  }
  await fetching;
  return fileName;
};

// When each visitor's request for a clip was last recorded. Watching a clip takes
// many requests (one per seek), which should count as one.
const REPEAT_WINDOW_MS = 60 * 60 * 1000;
const recorded = new Map();

// Saves who requested which clip. Runs in the background: a database problem
// must not stop the video.
const recordRequest = ({ ip, camera, start }) => {
  const address = ip.replace(/^::ffff:/, ''); // IPv4 seen over an IPv6 socket
  const key = `${address} ${camera} ${start.toISOString()}`;
  const now = Date.now();
  if (now - (recorded.get(key) ?? 0) < REPEAT_WINDOW_MS) return;

  recorded.set(key, now);
  new ClipRequest({
    ip: address,
    camera,
    startTime: start,
    durationSeconds: CLIP_SECONDS,
  })
    .save()
    .catch((error) => {
      recorded.delete(key); // so that the visitor's next request tries again
      console.error('Unable to record clip request:', error.message);
    });
};

const forgetOldRequests = () => {
  const cutoff = Date.now() - REPEAT_WINDOW_MS;
  for (const [key, time] of recorded) {
    if (time < cutoff) recorded.delete(key);
  }
};

const sendError = (error, response) => {
  if (error.expose) {
    return response.status(error.status).json({ error: error.message });
  }
  console.error('Clip error:', error.message, error.cause?.message ?? '');
  response.status(502).json({ error: 'Unable to retrieve video' });
};

const router = express.Router();

router.get('/', async (request, response) => {
  try {
    const camera = validateCamera(request.query.camera);
    const start = validateStart(request.query.start);
    const fileName = await ensureClip({ camera, start });

    // Undefined if the visitor disconnected while the clip was being prepared.
    if (request.ip) recordRequest({ ip: request.ip, camera, start });

    // sendFile supports Range requests, which seeking in a <video> needs.
    response.sendFile(fileName, { root: CACHE_DIR }, (error) => {
      // Once headers are sent, errors are usually the viewer seeking or leaving.
      if (error && !response.headersSent) {
        // The requested byte range is invalid: not a server failure.
        if (error.status === 416) {
          return response.status(416).json({ error: 'Invalid range' });
        }
        sendError(error, response);
      }
    });
  } catch (error) {
    sendError(error, response);
  }
});

// What the player needs to offer only times that have footage.
router.get('/availability', async (request, response) => {
  try {
    const camera = validateCamera(request.query.camera);
    const recordings = await listRecordings({ streamPath: camera });
    response.json({
      clipSeconds: CLIP_SECONDS,
      maxAgeHours: MAX_AGE_HOURS,
      recordings,
    });
  } catch (error) {
    sendError(error, response);
  }
});

const startCleanup = () => {
  const run = () => {
    forgetOldRequests();
    removeExpired().catch((error) =>
      console.error('Clip cleanup failed:', error.message)
    );
  };
  run();
  setInterval(run, CLEANUP_INTERVAL_MS).unref();
};

module.exports = { router, startCleanup };
