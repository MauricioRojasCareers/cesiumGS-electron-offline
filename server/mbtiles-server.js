const http = require('http');
const path = require('path');
const fs = require('fs');

const PORT = 8080;
const TILES_DIR = path.join(__dirname, 'converted-mbtiles-tiles');

// Check if converted tiles directory exists
if (!fs.existsSync(TILES_DIR)) {
  console.error(`❌ Converted tiles directory not found: ${TILES_DIR}`);
  console.log('Please run: node mbtiles-converter.js first');
  process.exit(1);
}

console.log('✅ Using converted PNG tiles');

// Load metadata
let metadata = null;
try {
  const metadataPath = path.join(TILES_DIR, 'metadata.json');
  if (fs.existsSync(metadataPath)) {
    metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    console.log(`📊 Zoom levels: ${metadata.minZoom} to ${metadata.maxZoom}`);
    console.log(`🗺️  Tile bounds: x(${metadata.bounds.min_x}-${metadata.bounds.max_x}), y(${metadata.bounds.min_y}-${metadata.bounds.max_y})`);
  }
} catch (err) {
  console.error('Error loading metadata:', err);
}

const server = http.createServer((req, res) => {
  // Enable CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  // Handle preflight requests
  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;

  // Serve tile
  if (pathname.match(/^\/(\d+)\/(\d+)\/(\d+)\.png$/)) {
    const [, z, x, y] = pathname.match(/^\/(\d+)\/(\d+)\/(\d+)\.png$/);
    const zoom = parseInt(z);
    const tileX = parseInt(x);
    const tileY = parseInt(y);

    console.log(`🔍 Requesting tile: ${zoom}/${tileX}/${tileY}`);

    // Construct file path
    const tilePath = path.join(TILES_DIR, z, x, `${y}.png`);

    // Check if tile file exists
    if (!fs.existsSync(tilePath)) {
      console.log(`⚠️  Tile not found: ${zoom}/${tileX}/${tileY}`);
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Tile not found');
      return;
    }

    // Read tile file
    fs.readFile(tilePath, (err, data) => {
      if (err) {
        console.error(`❌ Error reading tile file ${tilePath}:`, err);
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('File read error');
        return;
      }

      // Get file stats for headers
      fs.stat(tilePath, (err, stats) => {
        if (err) {
          console.error(`❌ Error getting file stats for ${tilePath}:`, err);
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('File stat error');
          return;
        }

        // Set headers for PNG
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Content-Length', data.length);
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.setHeader('Last-Modified', stats.mtime.toUTCString());
        res.setHeader('ETag', `"${stats.mtime.getTime()}-${stats.size}"`);

        console.log(`✅ Serving tile ${zoom}/${tileX}/${tileY} (${data.length} bytes)`);
        res.writeHead(200);
        res.end(data);
      });
    });
  }
  // Serve metadata
  else if (pathname === '/metadata.json') {
    if (metadata) {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.end(JSON.stringify(metadata, null, 2));
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Metadata not found');
    }
  }
  // Serve info page
  else if (pathname === '/') {
    const info = `
<!DOCTYPE html>
<html>
<head>
    <title>MBTiles Server</title>
    <style>
        body { font-family: Arial, sans-serif; margin: 40px; }
        .info { background: #f5f5f5; padding: 20px; border-radius: 8px; }
        .endpoint { background: #e8f4f8; padding: 10px; margin: 10px 0; border-radius: 4px; }
    </style>
</head>
<body>
    <h1>🗺️ MBTiles Server</h1>
    <div class="info">
        <h2>Server Information</h2>
        <p><strong>Status:</strong> ✅ Running</p>
        <p><strong>Port:</strong> ${PORT}</p>
        <p><strong>Tiles Directory:</strong> ${path.basename(TILES_DIR)}</p>
        <p><strong>Zoom Levels:</strong> ${metadata ? `${metadata.minZoom} to ${metadata.maxZoom}` : 'N/A'}</p>
        ${metadata ? `<p><strong>Tile Bounds:</strong> x(${metadata.bounds.min_x}-${metadata.bounds.max_x}), y(${metadata.bounds.min_y}-${metadata.bounds.max_y})</p>` : ''}
    </div>
    
    <h2>Available Endpoints</h2>
    <div class="endpoint">
        <strong>GET /{z}/{x}/{y}.png</strong> - MBTiles tiles (PNG format)
    </div>
    <div class="endpoint">
        <strong>GET /metadata.json</strong> - Tile metadata
    </div>
    
    <h2>Test Links</h2>
    <p><a href="/metadata.json">View Metadata</a></p>
    ${metadata ? `<p><a href="/${metadata.minZoom}/${metadata.bounds.min_x}/${metadata.bounds.min_y}.png">Test Tile (${metadata.minZoom}/${metadata.bounds.min_x}/${metadata.bounds.min_y})</a></p>` : ''}
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html');
    res.end(info);
  }
  else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`🗺️  MBTiles server running on http://localhost:${PORT}`);
  console.log(`📁 Serving from: ${TILES_DIR}`);
  console.log('Available endpoints:');
  console.log(`  GET /{z}/{x}/{y}.png  - Converted PNG tiles`);
  console.log(`  GET /metadata.json    - Tile metadata`);
  console.log(`  GET /                - Server info page`);
  console.log('Press Ctrl+C to stop the server');
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down MBTiles server...');
  server.close(() => {
    console.log('✅ Server stopped');
    process.exit(0);
  });
});
