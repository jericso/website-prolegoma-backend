require('dotenv').config();
const express = require('express');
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

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
