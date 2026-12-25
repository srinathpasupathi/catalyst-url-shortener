'use strict';

const { createHandler } = require('./app');
const { connectUser, connectPublic } = require('./catalyst');

module.exports = createHandler({ connectUser, connectPublic });
