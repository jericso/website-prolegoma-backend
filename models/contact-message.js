const mongoose = require('mongoose');

mongoose.set('strictQuery', false);

const url = process.env.CONTACTMESSAGES_MONGODB_URI;

// Mask the password so credentials don't end up in the server logs.
const redactedUrl = url?.replace(/\/\/([^:/@]+):[^@]*@/, '//$1:****@');
console.log('connecting to', redactedUrl);
// Each model gets its own connection because they live in different
// databases; mongoose.connect() only supports one shared connection.
const connection = mongoose.createConnection(url);

connection
  .asPromise()
  .then(() => {
    console.log('connected to MongoDB (contactUs)');
  })
  .catch((error) => {
    console.log('error connecting to MongoDB (contactUs):', error.message);
  });

const contactMessageSchema = new mongoose.Schema({
  name: {
    type: String,
    minLength: 3,
    required: [true, 'Name required'],
  },
  // Optional, but must be a valid 10-digit number when given.
  number: {
    type: String,
    trim: true,
    validate: {
      validator: function (v) {
        return /^\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}$/.test(v);
      },
      message: (props) => `${props.value} is not a valid number`,
    },
  },
  email: {
    type: String,
    trim: true,
    lowercase: true,
    maxLength: 254,
    required: [true, 'Email required'],
    validate: {
      validator: function (v) {
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
      },
      message: (props) => `${props.value} is not a valid email`,
    },
  },
    message: {
      type: String,
      minLength: 10,
      required: [true, 'Message required'],
    }
});

contactMessageSchema.set('toJSON', {
  transform: (document, returnedObject) => {
    returnedObject.id = returnedObject._id.toString();
    delete returnedObject._id;
    delete returnedObject.__v;
  },
});

module.exports = connection.model('ContactMessage', contactMessageSchema);
