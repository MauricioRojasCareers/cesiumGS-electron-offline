#!/usr/bin/env node

/**
 * Simple tile server for serving offline tiles
 * This server can serve both PBF vector tiles and convert them to basic raster tiles
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = 8080;
const TILES_DIR = path.join(__dirname, 'geopackage-raster-tiles');

// MIME types
const MIME_TYPES = {
  '.pbf': 'application/x-protobuf',
  '.json': 'application/json',
  '.html': 'text/html',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
};

// Create a simple colored tile based on zoom level and position
function createBasicRasterTile(zoom, x, y) {
  // Create a simple 256x256 colored tile
  const size = 256;
  const buffer = Buffer.alloc(size * size * 4); // RGBA
  
  // Create a pattern based on zoom level and tile coordinates
  const colorVariation = (zoom * 10 + x + y) % 360;
  const hue = colorVariation;
  
  // Convert HSV to RGB (simplified)
  const saturation = 0.7;
  const value = 0.8;
  
  let r, g, b;
  const c = value * saturation;
  const x_val = c * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = value - c;
  
  if (hue < 60) { r = c; g = x_val; b = 0; }
  else if (hue < 120) { r = x_val; g = c; b = 0; }
  else if (hue < 180) { r = 0; g = c; b = x_val; }
  else if (hue < 240) { r = 0; g = x_val; b = c; }
  else if (hue < 300) { r = x_val; g = 0; b = c; }
  else { r = c; g = 0; b = x_val; }
  
  r = Math.round((r + m) * 255);
  g = Math.round((g + m) * 255);
  b = Math.round((b + m) * 255);
  
  // Fill the buffer with the calculated color
  for (let i = 0; i < buffer.length; i += 4) {
    buffer[i] = r;     // R
    buffer[i + 1] = g; // G  
    buffer[i + 2] = b; // B
    buffer[i + 3] = 200; // A (semi-transparent)
  }
  
  return buffer;
}

// Create a simple PNG header (very basic implementation)
function createSimplePNG() {
  // This is a minimal PNG implementation for demonstration
  // In production, use a proper PNG library
  const pngHeader = Buffer.from([
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, // PNG signature
    0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, // IHDR chunk
    0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, // 256x256
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, // 8-bit RGBA
    0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, // IDAT chunk
    0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, // Compressed data
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, // End of IDAT
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, // IEND chunk
    0x42, 0x60, 0x82
  ]);
  
  return pngHeader;
}

const server = http.createServer((req, res) => {
  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;
  
  // Enable CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }
  
  console.log(`${req.method} ${pathname}`);
  
  // Handle tile requests: /{z}/{x}/{y}.png
  const tileMatch = pathname.match(/^\/(\d+)\/(\d+)\/(\d+)\.png$/);
  
  if (tileMatch) {
    const [, z, x, y] = tileMatch;
    const tilePath = path.join(TILES_DIR, z, x, `${y}.png`);
    
    // Serve actual satellite PNG tile
    if (fs.existsSync(tilePath)) {
      const tileData = fs.readFileSync(tilePath);
      const fileStats = fs.statSync(tilePath);
      console.log(`📦 Serving tile ${z}/${x}/${y}.png (${tileData.length} bytes, modified: ${fileStats.mtime.toISOString()})`);
      
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': tileData.length,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Last-Modified': fileStats.mtime.toUTCString(),
        'ETag': `"${fileStats.mtime.getTime()}-${fileStats.size}"`
      });
      res.end(tileData);
    } else {
      console.log(`❌ Tile not found: ${tilePath}`);
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Tile not found');
    }
    return;
  }
  
  // Handle metadata request
  if (pathname === '/metadata.json') {
    const metadataPath = path.join(TILES_DIR, 'metadata.json');
    if (fs.existsSync(metadataPath)) {
      const metadata = fs.readFileSync(metadataPath);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=3600'
      });
      res.end(metadata);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Metadata not found');
    }
    return;
  }
  
  // Handle root request
  if (pathname === '/' || pathname === '/index.html') {
    const indexPath = path.join(TILES_DIR, 'index.html');
    if (fs.existsSync(indexPath)) {
      const html = fs.readFileSync(indexPath);
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Cache-Control': 'public, max-age=3600'
      });
      res.end(html);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Index not found');
    }
    return;
  }
  
  // Handle other requests
  const filePath = path.join(TILES_DIR, pathname);
  const ext = path.extname(filePath);
  
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const fileData = fs.readFileSync(filePath);
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': fileData.length,
      'Cache-Control': 'public, max-age=3600'
    });
    res.end(fileData);
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('File not found');
  }
});

server.listen(PORT, () => {
  console.log(`🗺️  Offline tile server running on http://localhost:${PORT}`);
  console.log(`📁 Serving GeoPackage raster tiles from: ${TILES_DIR}`);
  console.log(`\nAvailable endpoints:`);
  console.log(`  GET /{z}/{x}/{y}.png  - GeoPackage raster tiles (PNG format)`);
  console.log(`  GET /metadata.json    - Tile metadata`);
  console.log(`  GET /                - Server info page`);
  console.log(`\nPress Ctrl+C to stop the server`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down tile server...');
  server.close(() => {
    console.log('✅ Server stopped');
    process.exit(0);
  });
});
