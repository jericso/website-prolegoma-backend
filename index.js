const config = require('./config');
const express = require('express');
const axios = require('axios');
const morgan = require('morgan');
const app = express();
const port = config.web.port;

app.use(express.json());
app.use(morgan('tiny'));

let countries = null;

const initializeCountries = () => {
  const countriesUrl = 'https://studies.cs.helsinki.fi/restcountries/api/all';

  const request = axios
    .get(countriesUrl)
    .then((response) => {
      console.log(`Total countries fetched: ${response.data.length}`);
      countries = response.data;
      return true;
    })
    .catch((error) => {
      console.error('Error fetching data', error);
      return false;
    });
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
  const firstIndex = Math.floor(Math.random() * 222);
  const countriesSlice = countries.slice(firstIndex, firstIndex + 28);

  response.json(countriesSlice);
});

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
