require('dotenv').config();
const express = require('express');
const ContactMessage = require('./models/contact-message');
const axios = require('axios');
const morgan = require('morgan');
const clips = require('./clips');
const app = express();
const port = process.env.PROLEGOMA_BACKEND_PORT;

// Nginx runs on this machine. Trusting only it makes request.ip the visitor's
// address, and ignores any X-Forwarded-For header that visitors send themselves.
app.set('trust proxy', 'loopback');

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
        timeout: 15000,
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

// Retry until the countries load, waiting longer each time (5s up to 5min).
const loadCountries = async (delay = 5000) => {
  if (await initializeCountries()) return;
  console.log(`Retrying countries in ${delay / 1000}s`);
  setTimeout(() => loadCountries(Math.min(delay * 2, 300000)), delay);
};

loadCountries();

app.get('/', (request, response) => {
  response.send(
    `<h1>prolegoma.com backend</h1><p>Total countries available: ${
      countries ? countries.length : 'none'
    }</p>`
  );
});

app.get('/api/countries', (request, response) => {
  if (!countries) {
    return response.status(503).json({ error: 'Countries are not loaded yet' });
  }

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

app.use('/api/clips', clips.router);
clips.startCleanup();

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
