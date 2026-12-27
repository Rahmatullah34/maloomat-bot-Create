'use strict';

const REQUIRED_FUNCTION_EXPORTS = [
  'default',
  'useMultiFileAuthState',
  'fetchLatestBaileysVersion',
  'downloadMediaMessage',
];

const REQUIRED_OBJECT_EXPORTS = [
  'DisconnectReason',
  'WAMessageStubType',
];

function validateBaileysModule(api) {
  if (!api || typeof api !== 'object') {
    throw new TypeError('Baileys module did not return an export object.');
  }

  const missingFunctions = REQUIRED_FUNCTION_EXPORTS.filter(
    (name) => typeof api[name] !== 'function'
  );
  const missingObjects = REQUIRED_OBJECT_EXPORTS.filter(
    (name) => !api[name] || typeof api[name] !== 'object'
  );

  if (missingFunctions.length || missingObjects.length) {
    const missing = [...missingFunctions, ...missingObjects].join(', ');
    throw new Error('Installed Baileys version is missing required exports: ' + missing);
  }

  return api;
}

function createBaileysLoader(importer = () => import('@whiskeysockets/baileys')) {
  let loadPromise = null;

  return function loadBaileys() {
    if (!loadPromise) {
      loadPromise = Promise.resolve()
        .then(importer)
        .then(validateBaileysModule)
        .catch((error) => {
          // Allow a later connection attempt to retry a transient module-load failure.
          loadPromise = null;
          throw error;
        });
    }

    return loadPromise;
  };
}

const loadBaileys = createBaileysLoader();

module.exports = {
  createBaileysLoader,
  validateBaileysModule,
  loadBaileys,
};
