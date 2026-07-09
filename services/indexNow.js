/**
 * IndexNow API submission service
 * Submits URLs to Bing's IndexNow API for rapid indexing
 */
const https = require('https');

/**
 * Submit URLs to IndexNow API
 * @param {string[]} urls - Array of URLs to submit
 * @param {Object} config - Config object with indexNow settings
 * @returns {Promise<Object>} Submission result with statusCode and response
 */
async function submitToIndexNow(urls, config) {
  if (!config.indexNow || !config.indexNow.apiKey) {
    throw new Error('IndexNow not configured - missing API key');
  }
  
  const { apiKey, apiEndpoint, host, keyLocation } = config.indexNow;
  
  // Include keyLocation to help search engines verify the key
  const payload = {
    host,
    key: apiKey,
    keyLocation,
    urlList: urls
  };
  
  console.log('[IndexNow Submit] Payload:', JSON.stringify(payload, null, 2));
  
  return new Promise((resolve, reject) => {
    const url = new URL(apiEndpoint);
    const postData = JSON.stringify(payload);
    
    const options = {
      hostname: url.hostname,
      port: 443,
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    };
    
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          response: data,
          submittedUrls: urls.length
        });
      });
    });
    
    req.on('error', (error) => {
      reject(new Error(`IndexNow API request failed: ${error.message}`));
    });
    
    req.write(postData);
    req.end();
  });
}

module.exports = { submitToIndexNow };
