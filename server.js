/**
 * markdisk-cms — file-based publishing CMS.
 * Serves markdown posts from content/blog/ with YAML frontmatter.
 *
 * SSL: Set SSL_CERT_PATH and SSL_KEY_PATH to enable HTTPS on 443
 * with HTTP→HTTPS redirect on 80. Otherwise runs HTTP on config.port.
 */
const fs = require('fs');
const http = require('http');
const https = require('https');
const express = require('express');
const path = require('path');
const config = require('./config');
const blogRoutes = require('./routes/blog');
const createLeadMagnetRouter = require('./routes/leadMagnet');
const { initDb: initLeadMagnetDb } = require('./services/leadMagnet/db');

const SSL_CERT_PATH = process.env.SSL_CERT_PATH || '';
const SSL_KEY_PATH = process.env.SSL_KEY_PATH || '';

const app = express();

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '32kb' }));
app.use(createLeadMagnetRouter(config));
app.use(blogRoutes(config));

const leadMagnetDbPath = path.resolve(
  (config.leadMagnet && config.leadMagnet.dbPath) || 'data/lead-magnets/lead-magnets.sqlite'
);
initLeadMagnetDb(leadMagnetDbPath).catch((err) => {
  console.warn('[lead-magnet] DB init failed:', err.message);
});

app.use((req, res) => {
  res.status(404).send(`
    <!DOCTYPE html>
    <html><head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Not Found</title></head>
    <body style="font-family:sans-serif;padding:2rem;text-align:center;">
      <h1>404 Not Found</h1>
      <p><a href="/">Go to ${config.siteName}</a></p>
    </body></html>
  `);
});

function hasSslCerts() {
  return SSL_CERT_PATH && SSL_KEY_PATH && fs.existsSync(SSL_CERT_PATH) && fs.existsSync(SSL_KEY_PATH);
}

function startHttpOnly(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(port, () => {
      console.log(`markdisk-cms running at http://localhost:${port}`);
      console.log(`  Home: http://localhost:${port}/`);
      console.log(`  Search: http://localhost:${port}/search`);
      console.log(`  Sitemap: http://localhost:${port}/sitemap.xml`);
      resolve(server);
    });
    server.on('error', reject);
  });
}

function startHttpsWithRedirect() {
  const sslOpts = {
    key: fs.readFileSync(SSL_KEY_PATH),
    cert: fs.readFileSync(SSL_CERT_PATH)
  };

  const httpsServer = https.createServer(sslOpts, app);
  const httpRedirect = http.createServer((req, res) => {
    const host = (req.headers.host || 'localhost').replace(/:80$/, '');
    res.writeHead(301, { Location: `https://${host}${req.url}` });
    res.end();
  });

  return Promise.all([
    new Promise((resolve, reject) => {
      httpsServer.listen(443, () => {
        console.log('markdisk-cms running HTTPS on port 443');
        console.log('  HTTP→HTTPS redirect on port 80');
        resolve(httpsServer);
      });
      httpsServer.on('error', reject);
    }),
    new Promise((resolve, reject) => {
      httpRedirect.listen(80, () => {
        console.log('  HTTP redirect server listening on port 80');
        resolve(httpRedirect);
      });
      httpRedirect.on('error', reject);
    })
  ]);
}

async function main() {
  const port = parseInt(config.port, 10) || 3080;

  if (hasSslCerts()) {
    startHttpsWithRedirect().catch((err) => {
      console.error('HTTPS server error:', err.message);
      if (err.code === 'EACCES') {
        console.error('Ports 80/443 require elevated privileges.');
      }
      process.exit(1);
    });
  } else {
    startHttpOnly(port).catch((err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`Port ${port} is in use. Set PORT and try again.`);
      } else {
        console.error('Server error:', err);
      }
      process.exit(1);
    });
  }
}

main();
