/**
 * Tile Network Interceptor
 * Intercepts Cesium tile requests and saves them locally
 */

class TileInterceptor {
  constructor(options = {}) {
    this.outputDir = options.outputDir || './intercepted-tiles';
    this.enabled = options.enabled || false;
    this.providers = options.providers || ['maptiler', 'bing', 'mapbox'];
    this.savedTiles = new Set();
    
    // Create output directory if it doesn't exist (async)
    this.ensureOutputDir().catch(err => {
      console.error('Failed to create output directory:', err);
    });
  }

  async ensureOutputDir() {
    // This will be called from the renderer process
    console.log('🔧 Output directory:', this.outputDir);
    
    try {
      const fs = require('fs');
      const path = require('path');
      
      // Create the output directory if it doesn't exist
      if (!fs.existsSync(this.outputDir)) {
        fs.mkdirSync(this.outputDir, { recursive: true });
        console.log('✅ Created output directory:', this.outputDir);
      }
    } catch (error) {
      console.error('❌ Failed to create output directory:', error);
    }
  }

  /**
   * Check if a URL is a tile request we want to intercept
   */
  isTileRequest(url) {
    const tilePatterns = [
      /maptiler\.com\/tiles/,
      /virtualearth\.net\/tiles/,
      /mapbox\.com\/styles/,
      /tile\.openstreetmap\.org/,
      /api\.mapbox\.com\/v4/,
      /cesium\.com\/api\/v1\/assets\/\d+\/endpoint\/\?access_token=/, // Cesium Ion
      /api\.cesium\.com\/v1\/assets\/\d+\/endpoint/, // Cesium Ion
      /tiles\.arcgis\.com/, // ArcGIS
      /server\.arcgisonline\.com/, // ArcGIS
      /basemaps\.cartocdn\.com/, // CartoDB
      /tile\.thunderforest\.com/, // Thunderforest
      /tiles\.stamen\.com/, // Stamen
      /tile\.openstreetmap\.org/, // OpenStreetMap
      /[a-z]+\.tile\.openstreetmap\.org/, // OSM variants
      /tiles\d?\.googleapis\.com/, // Google
      /mt\d?\.google\.com/, // Google
      /khms\d?\.google\.com/, // Google
      /kh\.googleapis\.com/, // Google
      /tile\.openstreetmap\.org/, // OSM
      /[a-z]+\.tile\.openstreetmap\.org/ // OSM variants
    ];
    
    const isTile = tilePatterns.some(pattern => pattern.test(url));
    
    // Also check for common tile URL patterns
    const hasTilePattern = /\/(\d+)\/(\d+)\/(\d+)\.(jpg|jpeg|png|webp)/.test(url) ||
                          /\/tiles\/[^\/]+\/(\d+)\/(\d+)\/(\d+)\./.test(url) ||
                          /\/tiles\/([a-f0-9]+)\.(jpg|jpeg|png|webp)/.test(url); // Bing quadkey
    
    if (isTile || hasTilePattern) {
      console.log('🎯 Detected tile request:', url);
    }
    
    return isTile || hasTilePattern;
  }

  /**
   * Extract tile coordinates from URL
   */
  extractTileCoords(url) {
    // MapTiler pattern: /tiles/satellite-v2/{z}/{x}/{y}.jpg
    const maptilerMatch = url.match(/\/tiles\/[^\/]+\/(\d+)\/(\d+)\/(\d+)\./);
    if (maptilerMatch) {
      return {
        z: parseInt(maptilerMatch[1]),
        x: parseInt(maptilerMatch[2]),
        y: parseInt(maptilerMatch[3]),
        provider: 'maptiler'
      };
    }

    // Bing pattern: /tiles/a{quadkey}.jpeg
    const bingMatch = url.match(/\/tiles\/([a-f0-9]+)\.jpeg/);
    if (bingMatch) {
      const quadkey = bingMatch[1];
      // Convert quadkey to z/x/y
      const coords = this.quadkeyToZXY(quadkey);
      console.log(`🔍 Bing quadkey conversion: ${quadkey} -> z:${coords.z}, x:${coords.x}, y:${coords.y}`);
      return {
        ...coords,
        provider: 'bing',
        quadkey: quadkey
      };
    }

    // Mapbox pattern: /v4/{style}/{z}/{x}/{y}.png
    const mapboxMatch = url.match(/\/v4\/[^\/]+\/(\d+)\/(\d+)\/(\d+)\./);
    if (mapboxMatch) {
      return {
        z: parseInt(mapboxMatch[1]),
        x: parseInt(mapboxMatch[2]),
        y: parseInt(mapboxMatch[3]),
        provider: 'mapbox'
      };
    }

    // Cesium Ion pattern: /api/v1/assets/{id}/endpoint?access_token=...&x={x}&y={y}&z={z}
    const cesiumMatch = url.match(/\/api\/v1\/assets\/\d+\/endpoint.*[?&]x=(\d+).*[?&]y=(\d+).*[?&]z=(\d+)/);
    if (cesiumMatch) {
      return {
        z: parseInt(cesiumMatch[3]),
        x: parseInt(cesiumMatch[1]),
        y: parseInt(cesiumMatch[2]),
        provider: 'cesium-ion'
      };
    }

    // Generic z/x/y pattern: /{z}/{x}/{y}.{ext}
    const genericMatch = url.match(/\/(\d+)\/(\d+)\/(\d+)\.(jpg|jpeg|png|webp)/);
    if (genericMatch) {
      return {
        z: parseInt(genericMatch[1]),
        x: parseInt(genericMatch[2]),
        y: parseInt(genericMatch[3]),
        provider: 'generic'
      };
    }

    return null;
  }

  /**
   * Convert Bing quadkey to z/x/y coordinates
   * This is the correct algorithm for Bing Maps quadkey conversion
   * Based on Microsoft's official documentation
   */
  quadkeyToZXY(quadkey) {
    let x = 0, y = 0;
    const z = quadkey.length;
    
    for (let i = z; i > 0; i--) {
      const mask = 1 << (i - 1);
      const digit = parseInt(quadkey[z - i]);
      
      if ((digit & 1) !== 0) x |= mask;
      if ((digit & 2) !== 0) y |= mask;
    }
    
    return { z, x, y };
  }

  /**
   * Save tile data to disk
   */
  async saveTile(url, tileData, coords) {
    if (!this.enabled || !coords) return;

    const { z, x, y, provider } = coords;
    const tileKey = `${provider}/${z}/${x}/${y}`;
    
    // Avoid duplicate saves
    if (this.savedTiles.has(tileKey)) return;
    
    try {
      const fs = require('fs');
      const path = require('path');
      const Buffer = require('buffer').Buffer;
      
      // Create directory structure: intercepted-tiles/provider/z/x/
      const tileDir = path.join(this.outputDir, provider, z.toString(), x.toString());
      if (!fs.existsSync(tileDir)) {
        fs.mkdirSync(tileDir, { recursive: true });
      }
      
      // Determine file extension
      const extension = url.includes('.jpg') ? 'jpg' : 
                       url.includes('.png') ? 'png' : 'jpg';
      
      // Create file path: intercepted-tiles/provider/z/x/y.extension
      const tilePath = path.join(tileDir, `${y}.${extension}`);
      
      // Convert Uint8Array to Buffer and save
      const buffer = Buffer.from(tileData);
      fs.writeFileSync(tilePath, buffer);
      
      this.savedTiles.add(tileKey);
      
      console.log(`💾 Saved tile: ${tileKey} (${tileData.length} bytes) to ${tilePath}`);
      console.log(`🔍 Tile coordinates: z=${z}, x=${x}, y=${y}, provider=${provider}`);
      
      // Update metadata
      await this.updateMetadata(coords);
      
    } catch (error) {
      console.error(`❌ Failed to save tile ${tileKey}:`, error.message);
    }
  }

  /**
   * Update metadata file with new tile information
   */
  async updateMetadata(coords) {
    try {
      const fs = require('fs');
      const path = require('path');
      
      const metadataPath = path.join(this.outputDir, 'metadata.json');
      let metadata = {};
      
      if (fs.existsSync(metadataPath)) {
        const data = fs.readFileSync(metadataPath, 'utf8');
        metadata = JSON.parse(data);
      }
      
      // Initialize metadata structure
      if (!metadata.tiles) metadata.tiles = {};
      if (!metadata.tiles[coords.provider]) metadata.tiles[coords.provider] = {};
      if (!metadata.tiles[coords.provider][coords.z]) metadata.tiles[coords.provider][coords.z] = [];
      
      // Add tile if not already present
      const tileId = `${coords.x}/${coords.y}`;
      if (!metadata.tiles[coords.provider][coords.z].includes(tileId)) {
        metadata.tiles[coords.provider][coords.z].push(tileId);
      }
      
      // Update stats
      metadata.lastUpdated = new Date().toISOString();
      metadata.totalTiles = Object.values(metadata.tiles).reduce((total, provider) => {
        return total + Object.values(provider).reduce((sum, zoom) => sum + zoom.length, 0);
      }, 0);
      
      // Save to file
      fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2));
      
    } catch (error) {
      console.error('❌ Failed to update metadata:', error.message);
    }
  }

  /**
   * Enable/disable interceptor
   */
  setEnabled(enabled) {
    this.enabled = enabled;
    console.log(`🔧 Tile interceptor ${enabled ? 'enabled' : 'disabled'}`);
  }

  /**
   * Get statistics about intercepted tiles
   */
  async getStats() {
    try {
      const fs = require('fs');
      const path = require('path');
      
      const metadataPath = path.join(this.outputDir, 'metadata.json');
      if (!fs.existsSync(metadataPath)) {
        return { totalTiles: 0, providers: {} };
      }
      
      const data = fs.readFileSync(metadataPath, 'utf8');
      const metadata = JSON.parse(data);
      return {
        totalTiles: metadata.totalTiles || 0,
        providers: metadata.tiles || {},
        lastUpdated: metadata.lastUpdated
      };
      
    } catch (error) {
      console.error('❌ Failed to get stats:', error.message);
      return { totalTiles: 0, providers: {} };
    }
  }
}

// Export for use in renderer
if (typeof module !== 'undefined' && module.exports) {
  module.exports = TileInterceptor;
} else {
  window.TileInterceptor = TileInterceptor;
}
