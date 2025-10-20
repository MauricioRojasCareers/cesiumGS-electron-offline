# Tile Caching System - How Network Requests Are Intercepted and Cached

## Overview

This application implements a sophisticated tile caching system that intercepts network requests to MapTiler's satellite imagery API and automatically caches tiles locally. This enables seamless offline functionality by serving cached tiles when the network is unavailable.

## How It Works

### 1. Network Request Interception

The caching system works by **intercepting HTTP requests** at the browser level before they reach the network. This is accomplished through JavaScript's ability to override native browser functions.

#### Key Files:
- `src/tile-interceptor.js` - Core interception logic
- `src/renderer.js` - Integration with Cesium.js

### 2. Request Interception Mechanism

```javascript
// Override XMLHttpRequest.prototype.open and send
const originalXHROpen = XMLHttpRequest.prototype.open;
const originalXHRSend = XMLHttpRequest.prototype.send;

XMLHttpRequest.prototype.open = function(method, url, ...args) {
  this._url = url; // Store URL for later processing
  return originalXHROpen.call(this, method, url, ...args);
};

XMLHttpRequest.prototype.send = function(data) {
  const xhr = this;
  const url = this._url;

  // Check if this is a tile request we want to intercept
  if (tileInterceptor.isTileRequest(url)) {
    console.log('🎯 Intercepting tile request:', url);
    
    // Add event listener for successful response
    xhr.addEventListener('load', function() {
      if (xhr.status === 200 && xhr.response) {
        const coords = tileInterceptor.extractTileCoords(url);
        if (coords) {
          // Convert response to buffer and save
          let tileData = new Uint8Array(xhr.response);
          tileInterceptor.saveTile(url, tileData, coords);
        }
      }
    });
  }

  return originalXHRSend.call(this, data);
};
```

### 3. Tile URL Pattern Recognition

The system identifies tile requests by matching URL patterns:

```javascript
isTileRequest(url) {
  const tilePatterns = [
    /maptiler\.com\/tiles/,           // MapTiler satellite tiles
    /virtualearth\.net\/tiles/,       // Bing Maps tiles
    /mapbox\.com\/styles/,            // Mapbox tiles
    /cesium\.com\/api\/v1\/assets/,   // Cesium Ion tiles
    /localhost:8080\/\d+\/\d+\/\d+/,  // Local tile server
  ];
  
  return tilePatterns.some(pattern => pattern.test(url));
}
```

### 4. Coordinate Extraction

Different tile providers use different URL formats. The system extracts coordinates from each:

#### MapTiler Format:
```
https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=...
```
```javascript
const maptilerMatch = url.match(/\/tiles\/[^\/]+\/(\d+)\/(\d+)\/(\d+)\./);
if (maptilerMatch) {
  return {
    z: parseInt(maptilerMatch[1]),  // Zoom level
    x: parseInt(maptilerMatch[2]),  // X coordinate
    y: parseInt(maptilerMatch[3]),  // Y coordinate
    provider: 'maptiler'
  };
}
```

#### Bing Maps Format (Quadkey):
```
https://ecn.t0.tiles.virtualearth.net/tiles/a0320100313123.jpeg?n=z&g=15401
```
```javascript
const bingMatch = url.match(/\/tiles\/([a-f0-9]+)\.jpeg/);
if (bingMatch) {
  const quadkey = bingMatch[1];
  const coords = this.quadkeyToZXY(quadkey); // Convert quadkey to z/x/y
  return {
    ...coords,
    provider: 'bing',
    quadkey: quadkey
  };
}
```

### 5. Tile Storage System

Cached tiles are stored in a hierarchical directory structure:

```
intercepted-tiles/
├── maptiler/
│   ├── 10/
│   │   ├── 512/
│   │   │   ├── 384.jpg
│   │   │   └── 385.jpg
│   │   └── 513/
│   │       └── 384.jpg
│   └── 11/
│       └── 1024/
│           └── 768.jpg
└── bing/
    └── 14/
        └── 2364/
            └── 3115.jpg
```

#### Storage Logic:
```javascript
async saveTile(url, tileData, coords) {
  const { z, x, y, provider } = coords;
  const tileKey = `${provider}/${z}/${x}/${y}`;
  
  // Avoid duplicate saves
  if (this.savedTiles.has(tileKey)) return;
  
  // Create directory structure: intercepted-tiles/provider/z/x/
  const tileDir = path.join(this.outputDir, provider, z.toString(), x.toString());
  if (!fs.existsSync(tileDir)) {
    fs.mkdirSync(tileDir, { recursive: true });
  }
  
  // Determine file extension from URL
  const extension = url.includes('.jpg') ? 'jpg' : 
                   url.includes('.png') ? 'png' : 'jpg';
  
  // Save tile: intercepted-tiles/provider/z/x/y.extension
  const tilePath = path.join(tileDir, `${y}.${extension}`);
  const buffer = Buffer.from(tileData);
  fs.writeFileSync(tilePath, buffer);
  
  console.log(`💾 Saved tile: ${tileKey} (${tileData.length} bytes)`);
}
```

### 6. Local Tile Server Integration

The cached tiles are served by a local HTTP server that:

1. **Checks local cache first**: Looks for tiles in `intercepted-tiles/`
2. **Falls back to external API**: If tile not cached, fetches from MapTiler
3. **Caches new tiles**: Automatically saves newly fetched tiles

```javascript
// Enhanced Tile Server Configuration
const tileServer = new EnhancedTileServer({
  port: 8080,
  tileDirectories: [
    "./intercepted-tiles", // Cached tiles (highest priority)
    "./generated-tiles-backup-20251019-130732",
    "./generated-tiles"
  ],
  fallbackProvider: 'maptiler', // Fetch missing tiles from MapTiler
  apiKey: 'BCi1tdhNlNN9lk1RLMOk',
  enableCaching: true,
});
```

### 7. Mode Switching

The system provides seamless switching between online and offline modes:

#### Online Mode (Default):
```javascript
const maptilerImageryProvider = new Cesium.UrlTemplateImageryProvider({
  url: 'https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=BCi1tdhNlNN9lk1RLMOk',
  // ... other config
});
```

#### Offline Mode:
```javascript
const offlineImageryProvider = new Cesium.UrlTemplateImageryProvider({
  url: 'http://localhost:8080/{z}/{x}/{y}.jpg', // Local server
  // ... other config
});
```

## Key Benefits

### 1. **Transparent Caching**
- No changes needed to Cesium.js or MapTiler API
- Works with any tile provider that follows standard URL patterns
- Automatic detection and caching of tile requests

### 2. **Efficient Storage**
- Hierarchical directory structure for fast lookups
- Avoids duplicate downloads
- Supports multiple tile providers simultaneously

### 3. **Seamless Offline Experience**
- Cached tiles served instantly from local storage
- Fallback to external API for missing tiles
- No interruption to user experience

### 4. **Cross-Provider Support**
- Handles different URL formats (MapTiler, Bing, Mapbox, etc.)
- Converts between coordinate systems (quadkey to z/x/y)
- Maintains provider-specific metadata

## Technical Implementation Details

### Request Flow:
1. **Cesium requests tile** → `https://api.maptiler.com/tiles/satellite-v2/10/512/384.jpg`
2. **XMLHttpRequest intercepted** → URL pattern matched
3. **Request proceeds normally** → Tile downloaded from MapTiler
4. **Response intercepted** → Tile data extracted
5. **Coordinates extracted** → `{z: 10, x: 512, y: 384, provider: 'maptiler'}`
6. **Tile saved locally** → `intercepted-tiles/maptiler/10/512/384.jpg`
7. **Tile displayed** → User sees the tile normally

### Offline Flow:
1. **Cesium requests tile** → `http://localhost:8080/10/512/384.jpg`
2. **Local server checks cache** → `intercepted-tiles/maptiler/10/512/384.jpg`
3. **Tile found and served** → Instant response from local storage
4. **Tile displayed** → User sees cached tile

## Usage

### Automatic Caching:
```javascript
// Just navigate around the map - tiles are cached automatically
viewer.camera.flyTo({
  destination: Cesium.Cartesian3.fromDegrees(-105.0, 40.0, 1000000)
});
```

### Manual Mode Switching:
```javascript
// Switch to offline mode (use cached tiles)
switchToOfflineMode();

// Switch back to online mode (use MapTiler API)
switchToOnlineMode();
```

### Check Cached Tiles:
```bash
# See what tiles have been cached
ls -la intercepted-tiles/maptiler/

# Count cached tiles
find intercepted-tiles/maptiler -name "*.jpg" | wc -l
```

## File Structure

```
src/
├── tile-interceptor.js     # Core caching logic
├── renderer.js            # Cesium integration
└── offline-manager.js     # Tile management

server/
└── enhanced-tile-server.js # Local tile server

intercepted-tiles/         # Cached tiles directory
├── maptiler/
├── bing/
└── metadata.json
```

This caching system provides a robust foundation for offline mapping applications, ensuring that once tiles are viewed, they're available even without an internet connection.
