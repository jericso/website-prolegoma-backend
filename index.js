require('dotenv').config();
const express = require('express');
const ContactMessage = require('./models/contact-message');
const ClipRequest = require('./models/clip-requests');
const axios = require('axios');
const morgan = require('morgan');
const app = express();
const port = process.env.PROLEGOMA_BACKEND_PORT;

app.use(express.json());
app.use(morgan('tiny'));

let countries = null;

const initializeCountries = async () => {
  const countriesUrl = 'https://api.restcountries.com/countries/v5';
  const headers = {
    Authorization: `Bearer ${process.env.RESTCOUNTRIES_API_KEY}`,
  };
  const limit = 100; // max objects per request on the current plan

  try {
    const all = [];
    let offset = 0;
    let more = true;

    while (more) {
      const response = await axios.get(countriesUrl, {
        headers,
        params: { limit, offset },
      });
      const { objects, meta } = response.data.data;
      all.push(...objects);
      more = meta.more;
      offset += limit;
    }

    // Only serve countries that have a flag image, so the UI shows a full set.
    countries = all.filter((country) => country.flag?.url_svg);
    console.log(
      `Total countries fetched: ${all.length}, with flags: ${countries.length}`
    );
    return true;
  } catch (error) {
    console.error('Error fetching data', error.response?.data ?? error);
    return false;
  }
};

initializeCountries();

app.get('/', (request, response) => {
  response.send(
    `<h1>prolegoma.com backend</h1><p>Total countries available: ${
      countries ? countries.length : 'none'
    }</p>`
  );
});

app.get('/api/countries', (request, response) => {
  const sliceSize = 35;
  const firstIndex = Math.floor(
    Math.random() * (countries.length - sliceSize + 1)
  );
  const countriesSlice = countries.slice(firstIndex, firstIndex + sliceSize);

  response.json(countriesSlice);
});

app.post('/api/contact-messages', (request, response, next) => {
  const body = request.body;

  if (!body.name || !body.email || !body.message) {
    return response.status(400).json({ error: 'Missing required fields' });
  }

  const contactMessage = new ContactMessage({
    name: body.name,
    // Store a blank number as absent so the optional field skips validation.
    number: body.number?.trim() || undefined,
    email: body.email,
    message: body.message,
  });

  contactMessage
    .save()
    .then((savedContactMessage) => {
      response.json(savedContactMessage);
    })
    .catch((error) => next(error));
});

const CLIP_LENGTH_MINUTES = 10;
const CLIP_WINDOW_HOURS = 24;

app.post('/api/clip-requests', (request, response, next) => {
  const body = request.body;

  if (!body.email || !body.startTime) {
    return response.status(400).json({ error: 'Missing required fields' });
  }

  // The clip (start + 10 minutes) must be fully recorded and within the
  // previous 24 hours. The frontend checks this too, but the API is public.
  const start = new Date(body.startTime);
  if (Number.isNaN(start.getTime())) {
    return response.status(400).json({ error: 'Invalid start time' });
  }
  const now = Date.now();
  const earliest = now - CLIP_WINDOW_HOURS * 60 * 60 * 1000;
  const latest = now - CLIP_LENGTH_MINUTES * 60 * 1000;
  if (start.getTime() < earliest || start.getTime() > latest) {
    return response.status(400).json({
      error: `Start time must be between ${CLIP_WINDOW_HOURS} hours and ${CLIP_LENGTH_MINUTES} minutes ago`,
    });
  }

  const clipRequest = new ClipRequest({
    email: body.email,
    startTime: start,
  });

  clipRequest
    .save()
    .then((savedClipRequest) => {
      response.json(savedClipRequest);
    })
    .catch((error) => next(error));
});

const errorHandler = (error, request, response, next) => {
  console.error(error.message);

  if (error.name === 'ValidationError') {
    return response.status(400).json({ error: error.message });
  }

  next(error);
};

app.use(errorHandler);

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
