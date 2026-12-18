// The built-in checks, in the order they run and report

import caching from './caching.js';
import compression from './compression.js';
import duplicates from './duplicates.js';
import fonts from './fonts.js';
import images from './images.js';
import minification from './minification.js';
import protocol from './protocol.js';
import requests from './requests.js';
import sourceMaps from './source-maps.js';

export const builtInChecks = [
  requests,
  compression,
  minification,
  caching,
  fonts,
  images,
  duplicates,
  sourceMaps,
  protocol,
];