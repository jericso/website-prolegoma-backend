const mongoose = require('mongoose');

mongoose.set('strictQuery', false);

const url = process.env.CLIPREQUESTS_MONGODB_URI;

// Mask the password so credentials don't end up in the server logs.
const redactedUrl = url?.replace(/\/\/([^:/@]+):[^@]*@/, '//$1:****@');
console.log('connecting to', redactedUrl);
// Each model gets its own connection because they live in different
// databases; mongoose.connect() only supports one shared connection.
const connection = mongoose.createConnection(url);

connection
  .asPromise()
  .then(() => {
    console.log('connected to MongoDB (clipRequests)');
  })
  .catch((error) => {
    console.log('error connecting to MongoDB (clipRequests):', error.message);
  });

const clipRequestSchema = new mongoose.Schema(
  {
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
    startTime: {
      type: Date,
      required: true,
    },
    isFulfilled: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt automatically
  },
);

clipRequestSchema.set('toJSON', {
  transform: (document, returnedObject) => {
    returnedObject.id = returnedObject._id.toString();
    delete returnedObject._id;
    delete returnedObject.__v;
  },
});

module.exports = connection.model('ClipRequest', clipRequestSchema);
