#!/usr/bin/env node

/**
 * Enhanced Tile Server
 * Serves both pre-existing tiles and dynamically generated tiles
 * Supports multiple tile sources and formats
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');
const { createCanvas, loadImage } = require('canvas');

class EnhancedTileServer {
  constructor(options = {}) {
    this.port = options.port || 8080;
    this.tileDirectories = options.tileDirectories || [
      './generated-tiles'
    ];
    this.fallbackProvider = options.fallbackProvider !== undefined ? options.fallbackProvider : 'maptiler';
    this.apiKey = options.apiKey || null;
    this.enableCaching = options.enableCaching !== false;
    this.cacheTimeout = options.cacheTimeout || 3600; // 1 hour
    
    // Tile cache
    this.tileCache = new Map();
    this.cacheTimestamps = new Map();
    
    // MIME types
    this.mimeTypes = {
      '.pbf': 'application/x-protobuf',
      '.json': 'application/json',
      '.html': 'text/html',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.terrain': 'application/vnd.quantized-mesh'
    };
    
    // Tile providers for fallback
    this.providers = {
      maptiler: {
        url: 'https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key={key}',
        format: 'jpg'
      },
      mapbox: {
        url: 'https://api.mapbox.com/styles/v1/mapbox/satellite-v9/tiles/{z}/{x}/{y}?access_token={key}',
        format: 'jpg'
      },
      google: {
        url: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
        format: 'jpg'
      },
      openstreetmap: {
        url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        format: 'png'
      }
    };
  }

  /**
   * Find tile in local directories
   */
  findLocalTile(z, x, y, format = 'png') {
    // Try both the requested format and common alternatives
    const formatsToTry = [format, format === 'png' ? 'jpg' : 'png'];
    
    for (const dir of this.tileDirectories) {
      // Standard format: {dir}/{z}/{x}/{y}.{format}
      for (const fmt of formatsToTry) {
        const tilePath = path.join(dir, z.toString(), x.toString(), `${y}.${fmt}`);
        if (fs.existsSync(tilePath)) {
          return tilePath;
        }
      }
      
      // Intercepted tiles format: {dir}/{provider}/{z}/{x}/{y}.{format}
      // Check for intercepted tiles directory structure
      if (dir.includes('intercepted-tiles')) {
        try {
          const providers = fs.readdirSync(dir);
          for (const provider of providers) {
            const providerPath = path.join(dir, provider);
            if (fs.statSync(providerPath).isDirectory()) {
              for (const fmt of formatsToTry) {
                const interceptedTilePath = path.join(providerPath, z.toString(), x.toString(), `${y}.${fmt}`);
                if (fs.existsSync(interceptedTilePath)) {
                  return interceptedTilePath;
                }
              }
            }
          }
        } catch (error) {
          // Directory doesn't exist or can't be read, continue to next directory
        }
      }
    }
    return null;
  }

  /**
   * Find terrain tile in local directories
   */
  findTerrainTile(z, x, y) {
    for (const dir of this.tileDirectories) {
      const terrainPath = path.join(dir, z.toString(), x.toString(), `${y}.terrain`);
      if (fs.existsSync(terrainPath)) {
        return terrainPath;
      }
    }
    return null;
  }

  /**
   * Check if tile is in cache
   */
  getCachedTile(z, x, y) {
    if (!this.enableCaching) return null;
    
    const key = `${z}/${x}/${y}`;
    const timestamp = this.cacheTimestamps.get(key);
    
    if (timestamp && Date.now() - timestamp < this.cacheTimeout * 1000) {
      return this.tileCache.get(key);
    }
    
    // Remove expired cache entry
    if (timestamp) {
      this.tileCache.delete(key);
      this.cacheTimestamps.delete(key);
    }
    
    return null;
  }

  /**
   * Cache tile data
   */
  cacheTile(z, x, y, data) {
    if (!this.enableCaching) return;
    
    const key = `${z}/${x}/${y}`;
    this.tileCache.set(key, data);
    this.cacheTimestamps.set(key, Date.now());
  }

  /**
   * Download tile from external provider
   */
  async downloadExternalTile(z, x, y) {
    if (!this.fallbackProvider) {
      throw new Error('No fallback provider configured');
    }
    
    const provider = this.providers[this.fallbackProvider];
    if (!provider) {
      throw new Error(`Unknown provider: ${this.fallbackProvider}`);
    }

    const url = provider.url
      .replace('{z}', z)
      .replace('{x}', x)
      .replace('{y}', y)
      .replace('{key}', this.apiKey || '');

    return new Promise((resolve, reject) => {
      const client = url.startsWith('https:') ? https : http;
      
      const req = client.get(url, (res) => {
        if (res.statusCode === 200) {
          const chunks = [];
          res.on('data', chunk => chunks.push(chunk));
          res.on('end', () => {
            const buffer = Buffer.concat(chunks);
            resolve(buffer);
          });
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${res.statusMessage}`));
        }
      });
      
      req.setTimeout(10000, () => {
        req.destroy();
        reject(new Error('Request timeout'));
      });
      
      req.on('error', reject);
    });
  }

  /**
   * Create a placeholder tile
   */
  createPlaceholderTile(z, x, y) {
    const canvas = createCanvas(256, 256);
    const ctx = canvas.getContext('2d');
    
    // Create a simple pattern based on tile coordinates
    const hue = (z * 10 + x + y) % 360;
    const saturation = 0.3;
    const lightness = 0.8;
    
    // Convert HSL to RGB
    const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const x_val = c * (1 - Math.abs((hue / 60) % 2 - 1));
    const m = lightness - c / 2;
    
    let r, g, b;
    if (hue < 60) { r = c; g = x_val; b = 0; }
    else if (hue < 120) { r = x_val; g = c; b = 0; }
    else if (hue < 180) { r = 0; g = c; b = x_val; }
    else if (hue < 240) { r = 0; g = x_val; b = c; }
    else if (hue < 300) { r = x_val; g = 0; b = c; }
    else { r = c; g = 0; b = x_val; }
    
    r = Math.round((r + m) * 255);
    g = Math.round((g + m) * 255);
    b = Math.round((b + m) * 255);
    
    // Fill background
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(0, 0, 256, 256);
    
    // Add tile coordinates text
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(`${z}/${x}/${y}`, 128, 128);
    
    // Add "Offline" text
    ctx.font = '10px Arial';
    ctx.fillText('Offline', 128, 145);
    
    return canvas.toBuffer('image/png');
  }

  /**
   * Get tile data from various sources
   */
  async getTileData(z, x, y) {
    // Check cache first
    const cached = this.getCachedTile(z, x, y);
    if (cached) {
      return cached;
    }
    
    // Try local files first
    const localPath = this.findLocalTile(z, x, y);
    if (localPath) {
      const data = fs.readFileSync(localPath);
      this.cacheTile(z, x, y, data);
      return data;
    }
    
    // If no local tile found and no fallback provider, return null
    if (!this.fallbackProvider) {
      return null;
    }
    
    // Try external provider as fallback
    try {
      const data = await this.downloadExternalTile(z, x, y);
      this.cacheTile(z, x, y, data);
      return data;
    } catch (error) {
      console.log(`Failed to download external tile ${z}/${x}/${y}: ${error.message}`);
      
      // Return placeholder tile only if fallback provider is configured
      const placeholder = this.createPlaceholderTile(z, x, y);
      this.cacheTile(z, x, y, placeholder);
      return placeholder;
    }
  }

  /**
   * Handle tile request
   */
  async handleTileRequest(req, res, z, x, y) {
    try {
      const tileData = await this.getTileData(z, x, y);
      
      if (tileData === null) {
        // No tile found and no fallback provider configured
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Tile not found');
        console.log(`❌ Tile not found: ${z}/${x}/${y}`);
        return;
      }
      
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': tileData.length,
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*'
      });
      
      res.end(tileData);
      
      console.log(`✅ Served tile ${z}/${x}/${y} (${tileData.length} bytes)`);
    } catch (error) {
      console.error(`❌ Error serving tile ${z}/${x}/${y}:`, error.message);
      
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal Server Error');
    }
  }

  /**
   * Handle terrain tile request
   */
  async handleTerrainRequest(req, res, z, x, y) {
    try {
      // Check cache first
      const cached = this.getCachedTile(z, x, y);
      if (cached) {
        res.writeHead(200, {
          'Content-Type': 'application/vnd.quantized-mesh',
          'Content-Length': cached.length,
          'Cache-Control': 'public, max-age=3600',
          'Access-Control-Allow-Origin': '*'
        });
        res.end(cached);
        console.log(`✅ Served cached terrain tile ${z}/${x}/${y} (${cached.length} bytes)`);
        return;
      }
      
      // Try to find local terrain tile
      const terrainPath = this.findTerrainTile(z, x, y);
      if (terrainPath) {
        const terrainData = fs.readFileSync(terrainPath);
        this.cacheTile(z, x, y, terrainData);
        
        res.writeHead(200, {
          'Content-Type': 'application/vnd.quantized-mesh',
          'Content-Length': terrainData.length,
          'Cache-Control': 'public, max-age=3600',
          'Access-Control-Allow-Origin': '*'
        });
        res.end(terrainData);
        console.log(`✅ Served terrain tile ${z}/${x}/${y} (${terrainData.length} bytes)`);
        return;
      }
      
      // No terrain tile found
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Terrain tile not found');
      console.log(`❌ Terrain tile not found: ${z}/${x}/${y}`);
      
    } catch (error) {
      console.error(`❌ Error serving terrain tile ${z}/${x}/${y}:`, error.message);
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal Server Error');
    }
  }

  /**
   * Handle terrain metadata request
   */
  handleTerrainMetadataRequest(req, res) {
    // Try to find terrain metadata in tile directories
    for (const dir of this.tileDirectories) {
      const metadataPath = path.join(dir, 'layer.json');
      if (fs.existsSync(metadataPath)) {
        const metadata = fs.readFileSync(metadataPath);
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        });
        res.end(metadata);
        console.log(`✅ Served terrain metadata from ${metadataPath}`);
        return;
      }
    }
    
    // If no terrain metadata found, return a Cesium-compatible response
    const basicMetadata = {
      tilejson: '2.1.0',
      name: 'Offline Terrain',
      description: 'Offline terrain tiles',
      version: '1.0.0',
      attribution: 'Offline Terrain Data',
      template: '{z}/{x}/{y}.terrain',
      format: 'quantized-mesh-1.0',
      projection: 'EPSG:4326',
      bounds: [-180, -90, 180, 90],
      center: [0, 0, 0],
      minzoom: 0,
      maxzoom: 15,
      tiles: ['{z}/{x}/{y}.terrain'],
      scheme: 'tms'
    };
    
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify(basicMetadata));
    console.log('✅ Served basic terrain metadata');
  }

  /**
   * Handle metadata request
   */
  handleMetadataRequest(req, res) {
    // Try to find metadata in tile directories
    for (const dir of this.tileDirectories) {
      const metadataPath = path.join(dir, 'metadata.json');
      if (fs.existsSync(metadataPath)) {
        const metadata = fs.readFileSync(metadataPath);
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=3600',
          'Access-Control-Allow-Origin': '*'
        });
        res.end(metadata);
        return;
      }
    }
    
    // Generate default metadata
    const defaultMetadata = {
      name: 'Enhanced Tile Server',
      description: 'Multi-source tile server with offline support',
      version: '1.0.0',
      tileDirectories: this.tileDirectories,
      fallbackProvider: this.fallbackProvider,
      caching: this.enableCaching
    };
    
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify(defaultMetadata, null, 2));
  }

  /**
   * Start the server
   */
  start() {
    const server = http.createServer(async (req, res) => {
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
        await this.handleTileRequest(req, res, parseInt(z), parseInt(x), parseInt(y));
        return;
      }
      
      // Handle terrain tile requests: /{z}/{x}/{y}.terrain
      const terrainMatch = pathname.match(/^\/(\d+)\/(\d+)\/(\d+)\.terrain$/);
      
      if (terrainMatch) {
        const [, z, x, y] = terrainMatch;
        await this.handleTerrainRequest(req, res, parseInt(z), parseInt(x), parseInt(y));
        return;
      }
      
      // Handle metadata request
      if (pathname === '/metadata.json') {
        this.handleMetadataRequest(req, res);
        return;
      }
      
      // Handle terrain metadata request
      if (pathname === '/layer.json') {
        this.handleTerrainMetadataRequest(req, res);
        return;
      }
      
      // Handle root request
      if (pathname === '/' || pathname === '/index.html') {
        const html = this.generateIndexHTML();
        res.writeHead(200, {
          'Content-Type': 'text/html',
          'Cache-Control': 'public, max-age=3600'
        });
        res.end(html);
        return;
      }
      
      // Handle other requests
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
    });
    
    server.listen(this.port, () => {
      console.log(`🗺️  Enhanced tile server running on http://localhost:${this.port}`);
      console.log(`📁 Tile directories: ${this.tileDirectories.join(', ')}`);
      console.log(`🔄 Fallback provider: ${this.fallbackProvider}`);
      console.log(`💾 Caching: ${this.enableCaching ? 'enabled' : 'disabled'}`);
      console.log(`\nAvailable endpoints:`);
      console.log(`  GET /{z}/{x}/{y}.png  - Tile requests`);
      console.log(`  GET /metadata.json    - Server metadata`);
      console.log(`  GET /                - Server info page`);
      console.log(`\nPress Ctrl+C to stop the server`);
    });
    
    // Graceful shutdown
    process.on('SIGINT', () => {
      console.log('\n🛑 Shutting down enhanced tile server...');
      server.close(() => {
        console.log('✅ Server stopped');
        process.exit(0);
      });
    });
    
    return server;
  }

  /**
   * Generate index HTML
   */
  generateIndexHTML() {
    return `
<!DOCTYPE html>
<html>
<head>
    <title>Enhanced Tile Server</title>
    <style>
        body { font-family: Arial, sans-serif; margin: 40px; }
        .header { color: #2c3e50; }
        .info { background: #ecf0f1; padding: 20px; border-radius: 5px; margin: 20px 0; }
        .endpoint { background: #3498db; color: white; padding: 10px; margin: 5px 0; border-radius: 3px; }
        .status { color: #27ae60; font-weight: bold; }
    </style>
</head>
<body>
    <h1 class="header">🗺️ Enhanced Tile Server</h1>
    
    <div class="info">
        <h2>Server Status</h2>
        <p class="status">✅ Online and running</p>
        <p><strong>Port:</strong> ${this.port}</p>
        <p><strong>Fallback Provider:</strong> ${this.fallbackProvider}</p>
        <p><strong>Caching:</strong> ${this.enableCaching ? 'Enabled' : 'Disabled'}</p>
    </div>
    
    <div class="info">
        <h2>Tile Directories</h2>
        <ul>
            ${this.tileDirectories.map(dir => `<li>${dir}</li>`).join('')}
        </ul>
    </div>
    
    <div class="info">
        <h2>Available Endpoints</h2>
        <div class="endpoint">GET /{z}/{x}/{y}.png - Tile requests</div>
        <div class="endpoint">GET /metadata.json - Server metadata</div>
        <div class="endpoint">GET / - This info page</div>
    </div>
    
    <div class="info">
        <h2>Usage Example</h2>
        <p>Request a tile: <code>http://localhost:${this.port}/10/512/384.png</code></p>
        <p>Get metadata: <code>http://localhost:${this.port}/metadata.json</code></p>
    </div>
</body>
</html>`;
  }
}

module.exports = EnhancedTileServer;

// Start server if this file is run directly
if (require.main === module) {
  const server = new EnhancedTileServer({
    port: 8080,
    tileDirectories: [
      './generated-tiles'      // Your generated MapTiler satellite tiles
    ],
    fallbackProvider: null,  // Disable external fallback to avoid placeholder tiles
    enableCaching: true
  });
  
  server.start();
}
