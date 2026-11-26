const mongoose = require('mongoose');

mongoose.set('strictQuery', false);

const url = process.env.CONTACTMESSAGES_MONGODB_URI;

console.log('connecting to', url);
mongoose
  .connect(url)

  .then(() => {
    console.log('connected to MongoDB');
  })
  .catch((error) => {
    console.log('error connecting to MongoDB:', error.message);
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

module.exports = mongoose.model('ContactMessage', contactMessageSchema);
