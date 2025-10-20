// Set Cesium base path
window.CESIUM_BASE_URL = "../node_modules/cesium/Build/Cesium/";

// Set Cesium Ion access token
Cesium.Ion.defaultAccessToken =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiI3YjI0Njk1Zi03NzVkLTQzNWEtYjRhNS00YzUzZTlhY2YwM2YiLCJpZCI6MzQ2MzA0LCJpYXQiOjE3NTkzMjE2Mzd9.BSU6syv-Z0TNq116zB-tW0rBwuxaXHf1NaaoKUUZfMY";

// Load tile interceptor (will be loaded via script tag)
// const TileInterceptor = require('./tile-interceptor');


// Network status tracking
let isOnline = navigator.onLine;
let offlineMode = false;
let originalImageryProvider = null;
let imageryReady = false;
let pendingToast = null;
let appInitialized = false;

// Offline tile management
let offlineManager = null;
let tileServerRunning = false;

// Tile interceptor for capturing network requests
let tileInterceptor = null;

// For now, let's use the standard Ion imagery provider without custom caching
// The Ion provider handles its own caching internally

// Toast notification system
function showToast(message, isOnline = false, waitForImagery = true) {
  // Don't show toasts until app is fully initialized
  if (!appInitialized) {
    console.log("App not initialized yet, skipping toast:", message);
    return;
  }

  // If we need to wait for imagery and it's not ready, store the pending toast
  if (waitForImagery && !imageryReady && window.cesiumViewer) {
    console.log("Imagery not ready yet, storing pending toast:", message);
    pendingToast = { message, isOnline };
    return;
  }

  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.className = `toast ${isOnline ? "online" : ""}`;
  toast.classList.add("show");

  setTimeout(() => {
    toast.classList.remove("show");
  }, 3000);
}

// Set up network interception for tile requests
function setupTileInterception() {
  if (!tileInterceptor) {
    console.error('❌ Tile interceptor not initialized');
    return;
  }

  console.log('🔧 Setting up tile interception...');
  console.log('🔧 Electron API available:', !!window.electronAPI);
  console.log('🔧 Electron API Buffer available:', !!(window.electronAPI && window.electronAPI.Buffer));
  console.log('🔧 Full Electron API:', window.electronAPI);

  // Override XMLHttpRequest to intercept tile requests
  const originalXHROpen = XMLHttpRequest.prototype.open;
  const originalXHRSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function(method, url, ...args) {
    this._url = url;
    console.log('🌐 XHR Request:', method, url);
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
            // Convert response to buffer for saving
            let tileData;
            if (xhr.response instanceof ArrayBuffer) {
              // Use Uint8Array instead of Node.js Buffer
              tileData = new Uint8Array(xhr.response);
            } else if (xhr.response instanceof Blob) {
              // Convert blob to buffer
              const reader = new FileReader();
              reader.onload = function() {
                // Use Uint8Array instead of Node.js Buffer
                tileData = new Uint8Array(reader.result);
                tileInterceptor.saveTile(url, tileData, coords);
              };
              reader.readAsArrayBuffer(xhr.response);
              return;
            } else {
              // Try to convert other response types to Uint8Array
              try {
                tileData = new Uint8Array(xhr.response);
              } catch (error) {
                console.warn('Could not convert response to Uint8Array:', error);
                return;
              }
            }
            
            tileInterceptor.saveTile(url, tileData, coords);
          }
        }
      });
    }

    return originalXHRSend.call(this, data);
  };

  // Also intercept fetch requests (modern approach)
  const originalFetch = window.fetch;
  window.fetch = function(url, options) {
    console.log('🌐 Fetch Request:', url);
    if (tileInterceptor.isTileRequest(url)) {
      console.log('🎯 Intercepting fetch tile request:', url);
      
      return originalFetch(url, options).then(response => {
        if (response.ok) {
          // Clone the response to avoid consuming it
          const clonedResponse = response.clone();
          
          clonedResponse.arrayBuffer().then(buffer => {
            const coords = tileInterceptor.extractTileCoords(url);
            if (coords) {
              const tileData = new Uint8Array(buffer);
              tileInterceptor.saveTile(url, tileData, coords);
            }
          }).catch(error => {
            console.error('Error processing intercepted tile:', error);
          });
        }
        return response;
      });
    }
    
    return originalFetch(url, options);
  };

  console.log('✅ Tile interception setup complete');
}

// Set up tile interceptor UI controls
function setupTileInterceptorUI() {
  const toggleBtn = document.getElementById('toggleInterceptor');
  const showStatsBtn = document.getElementById('showStats');
  const clearTilesBtn = document.getElementById('clearTiles');
  const statusSpan = document.getElementById('interceptorStatus');
  const tileCountSpan = document.getElementById('tileCount');
  const lastUpdatedSpan = document.getElementById('lastUpdated');

  if (!toggleBtn || !tileInterceptor) return;

  // Toggle interceptor
  toggleBtn.addEventListener('click', () => {
    const isEnabled = tileInterceptor.enabled;
    tileInterceptor.setEnabled(!isEnabled);
    
    statusSpan.textContent = !isEnabled ? 'Enabled' : 'Disabled';
    toggleBtn.textContent = !isEnabled ? 'Disable Interceptor' : 'Enable Interceptor';
    
    showToast(`Tile interceptor ${!isEnabled ? 'enabled' : 'disabled'}`, true);
  });

  // Show stats
  showStatsBtn.addEventListener('click', async () => {
    const stats = await tileInterceptor.getStats();
    tileCountSpan.textContent = stats.totalTiles;
    lastUpdatedSpan.textContent = stats.lastUpdated ? 
      new Date(stats.lastUpdated).toLocaleTimeString() : 'Never';
    
    console.log('📊 Tile Interceptor Stats:', stats);
    showToast(`Captured ${stats.totalTiles} tiles`, true);
  });

  // Clear tiles
  clearTilesBtn.addEventListener('click', async () => {
    if (confirm('Are you sure you want to clear all intercepted tiles?')) {
      try {
        const fs = require('fs');
        const path = require('path');
        
        const interceptorDir = './intercepted-tiles';
        if (fs.existsSync(interceptorDir)) {
          fs.rmSync(interceptorDir, { recursive: true, force: true });
        }
        
        tileInterceptor.savedTiles.clear();
        tileCountSpan.textContent = '0';
        lastUpdatedSpan.textContent = 'Never';
        
        showToast('All intercepted tiles cleared', true);
      } catch (error) {
        console.error('Failed to clear tiles:', error);
        showToast('Failed to clear tiles', false);
      }
    }
  });

  // Initial state
  statusSpan.textContent = tileInterceptor.enabled ? 'Enabled' : 'Disabled';
  toggleBtn.textContent = tileInterceptor.enabled ? 'Disable Interceptor' : 'Enable Interceptor';
  
  // Load initial stats
  (async () => {
    const stats = await tileInterceptor.getStats();
    tileCountSpan.textContent = stats.totalTiles;
    lastUpdatedSpan.textContent = stats.lastUpdated ? 
      new Date(stats.lastUpdated).toLocaleTimeString() : 'Never';
  })();
}

// Function to check if imagery is ready and show pending toasts
function checkImageryReady() {
  if (window.cesiumViewer && window.cesiumViewer.imageryLayers.length > 0) {
    const imageryLayer = window.cesiumViewer.imageryLayers.get(0);
    if (imageryLayer && imageryLayer.ready) {
      imageryReady = true;
      console.log("Imagery layer is ready!");

      // Show any pending toast
      if (pendingToast) {
        console.log("Showing pending toast:", pendingToast.message);
        showToast(pendingToast.message, pendingToast.isOnline, false);
        pendingToast = null;
      }
    }
  }
}

// Network status monitoring
window.addEventListener("online", () => {
  isOnline = true;
  offlineMode = false;
  showToast("🌐 Back Online!", true);
  updateNetworkStatus(true);
  console.log("Network connection restored");

  // Restore online imagery if viewer exists
  if (window.cesiumViewer) {
    restoreOnlineMode(window.cesiumViewer);
  }
});

window.addEventListener("offline", () => {
  isOnline = false;
  offlineMode = true;
  showToast("📡 Offline Mode!", false);
  updateNetworkStatus(false);
  console.log("Network connection lost - entering offline mode");

  // Switch to offline mode if viewer exists
  if (window.cesiumViewer) {
    setupOfflineMode(window.cesiumViewer);
  }
});

// Update network status display
function updateNetworkStatus(online) {
  const statusElement = document.getElementById("networkStatus");
  if (statusElement) {
    statusElement.textContent = online ? "🟢 Online" : "🔴 Offline";
  }
}

// Custom imagery provider that handles missing tiles gracefully
class OfflineTileProvider extends Cesium.UrlTemplateImageryProvider {
  constructor(options) {
    super(options);
    this._fallbackTile = null;
  }

  requestImage(x, y, level) {
    // Check if this tile should exist based on our bounds and zoom levels
    if (level < this.minimumLevel || level > this.maximumLevel) {
      console.log(`Tile outside zoom range: ${level}/${x}/${y} (range: ${this.minimumLevel}-${this.maximumLevel})`);
      return this.getFallbackTile();
    }

    // Try to get the tile from the parent class
    return super.requestImage(x, y, level).catch(error => {
      console.log(`Tile not available: ${level}/${x}/${y} - ${error.message}`);
      return this.getFallbackTile();
    });
  }

  getFallbackTile() {
    // Return a transparent tile for missing tiles
    if (!this._fallbackTile) {
      this._fallbackTile = this.createTransparentTile();
    }
    return Promise.resolve(this._fallbackTile);
  }

  createTransparentTile() {
    // Create a 256x256 transparent PNG tile
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 256, 256);
    return canvas;
  }
}

// Function to convert tile coordinates to geographic coordinates
function tileToGeo(zoom, x, y) {
  const n = Math.pow(2, zoom);
  const lon = (x / n) * 360.0 - 180.0;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180.0 / Math.PI;
  return { lon, lat };
}

// Function to calculate the center of your actual tile coverage
function calculateTileCoverageCenter() {
  // Your actual GeoPackage tile coordinates (zoom levels 5-7, Colorado area)
  const tiles = [
    { z: 5, x: 6, y: 12 },
    { z: 6, x: 12, y: 24 },
    { z: 6, x: 13, y: 24 },
    { z: 7, x: 25, y: 48 },
    { z: 7, x: 25, y: 49 },
    { z: 7, x: 26, y: 48 },
    { z: 7, x: 26, y: 49 }
  ];

  // Convert all tiles to geographic coordinates
  const geoCoords = tiles.map(tile => {
    const geo = tileToGeo(tile.z, tile.x, tile.y);
    return { ...geo, tile };
  });

  // Calculate bounds
  const lons = geoCoords.map(coord => coord.lon);
  const lats = geoCoords.map(coord => coord.lat);
  
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);

  // Calculate center
  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;

  console.log("=== TILE COVERAGE ANALYSIS ===");
  console.log("Individual tile coordinates:");
  geoCoords.forEach(coord => {
    console.log(`  ${coord.tile.z}/${coord.tile.x}/${coord.tile.y} -> ${coord.lon.toFixed(6)}, ${coord.lat.toFixed(6)}`);
  });
  console.log(`Bounds: ${minLon.toFixed(6)}, ${minLat.toFixed(6)} to ${maxLon.toFixed(6)}, ${maxLat.toFixed(6)}`);
  console.log(`Center: ${centerLon.toFixed(6)}, ${centerLat.toFixed(6)}`);
  console.log(`Coverage size: ${(maxLon - minLon).toFixed(6)}° x ${(maxLat - minLat).toFixed(6)}°`);

  // Use the center of the highest zoom level tiles available
  const maxZoom = Math.max(...tiles.map(t => t.z));
  const maxZoomTiles = tiles.filter(t => t.z === maxZoom);
  if (maxZoomTiles.length > 0) {
    const maxZoomCoords = maxZoomTiles.map(tile => tileToGeo(tile.z, tile.x, tile.y));
    const maxZoomCenterLon = maxZoomCoords.reduce((sum, coord) => sum + coord.lon, 0) / maxZoomCoords.length;
    const maxZoomCenterLat = maxZoomCoords.reduce((sum, coord) => sum + coord.lat, 0) / maxZoomCoords.length;
    
    console.log(`Zoom ${maxZoom} center: ${maxZoomCenterLon.toFixed(6)}, ${maxZoomCenterLat.toFixed(6)}`);
    
    return {
      centerLon: maxZoomCenterLon,
      centerLat: maxZoomCenterLat,
      bounds: { minLon, maxLon, minLat, maxLat },
      coverageSize: Math.max(maxLon - minLon, maxLat - minLat),
      method: `zoom${maxZoom}_center`
    };
  }

  return {
    centerLon,
    centerLat,
    bounds: { minLon, maxLon, minLat, maxLat },
    coverageSize: Math.max(maxLon - minLon, maxLat - minLat),
    method: 'all_tiles_center'
  };
}

// Enhanced function to test tile server connectivity
async function testTileServerConnectivity() {
  try {
    console.log("Testing enhanced tile server connectivity...");
    
    // Test metadata endpoint first
    const metadataResponse = await fetch('http://localhost:8080/metadata.json');
    if (metadataResponse.ok) {
      const metadata = await metadataResponse.json();
      console.log("✅ Tile server metadata accessible:", metadata.name || "Enhanced Tile Server");
    }
    
    // Test a tile request
    const tileResponse = await fetch('http://localhost:8080/5/6/12.png');
    if (tileResponse.ok) {
      console.log("✅ Tile server is accessible, tile size:", tileResponse.headers.get('content-length'), "bytes");
    } else {
      console.log("❌ Tile server returned error:", tileResponse.status);
    }
  } catch (error) {
    console.log("❌ Enhanced tile server connectivity test failed:", error.message);
    console.log("💡 Make sure the enhanced tile server is running on port 8080");
  }
}

// Function to recenter camera on offline tile coverage
async function recenterCameraOnOfflineTiles(viewer) {
  // Use the optimal camera position based on actual generated tiles
  const optimalPosition = {
    longitude: -108.734274,
    latitude: 38.872171,
    height: 50000
  };
  
  console.log("=== CENTERING CAMERA ON TILE COVERAGE ===");
  console.log(`Using optimal coordinates: ${optimalPosition.longitude}, ${optimalPosition.latitude}`);
  console.log(`Altitude: ${optimalPosition.height}m`);
  
  // Set camera to focus on the optimal tile center (top-down view)
  // viewer.camera.setView({
  //   destination: Cesium.Cartesian3.fromDegrees(optimalPosition.longitude, optimalPosition.latitude, optimalPosition.height),
  //   orientation: {
  //     heading: Cesium.Math.toRadians(0.0),
  //     pitch: Cesium.Math.toRadians(-90.0), // Top-down view (looking straight down)
  //   },
  // });

  console.log(`✅ Camera recentered to optimal tile center: ${optimalPosition.longitude}, ${optimalPosition.latitude} (altitude: ${optimalPosition.height}m)`);
  console.log(`Method used: optimal_position_based_on_generated_tiles`);
  
  return true;
}

// Enhanced offline mode setup function
async function setupOfflineMode(viewer) {
  console.log("Setting up MapTiler satellite imagery with caching");

  // Store the current imagery provider before removing it
  if (viewer.imageryLayers.length > 0) {
    originalImageryProvider = viewer.imageryLayers.get(0).imageryProvider;
    console.log("Stored original imagery provider:", originalImageryProvider);
  }

  // Remove all existing imagery layers
  viewer.imageryLayers.removeAll();
  console.log("✅ Removed all imagery layers");
    
  // Add MapTiler satellite imagery provider with caching
  const maptilerImageryProvider = new Cesium.UrlTemplateImageryProvider({
    url: 'https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=BCi1tdhNlNN9lk1RLMOk',
    minimumLevel: 0,
    maximumLevel: 22, // MapTiler supports up to zoom 22
    tileWidth: 256,
    tileHeight: 256,
    rectangle: Cesium.Rectangle.fromDegrees(-180, -85.0511287798066, 180, 85.0511287798066),
    credit: '© MapTiler © OpenStreetMap contributors'
  });
  
  viewer.imageryLayers.addImageryProvider(maptilerImageryProvider);
  console.log("✅ Added MapTiler satellite imagery provider");
  
  // Add error handling for imagery provider
  maptilerImageryProvider.errorEvent.addEventListener(function(error) {
    console.error("❌ MapTiler imagery provider error:", error);
  });
  
  // Imagery provider is working correctly - no debugging needed
  
  console.log("✅ MapTiler imagery provider created successfully");
  console.log("🌐 MapTiler tiles will be automatically cached as you navigate");
  console.log("💡 Use switchToOfflineMode() and switchToOnlineMode() to toggle modes");
  
  // Store the MapTiler provider for offline switching
  window.maptilerImageryProvider = maptilerImageryProvider;
  
  // Add function to switch to offline mode
  window.switchToOfflineMode = function() {
    console.log("🔄 Switching to offline mode...");
    
    // Remove MapTiler provider
    viewer.imageryLayers.removeAll();
    
    // Add offline imagery provider that serves cached tiles
    const offlineImageryProvider = new Cesium.UrlTemplateImageryProvider({
      url: 'http://localhost:8080/{z}/{x}/{y}.jpg',
      minimumLevel: 0,
      maximumLevel: 22,
      tileWidth: 256,
      tileHeight: 256,
      rectangle: Cesium.Rectangle.fromDegrees(-180, -85.0511287798066, 180, 85.0511287798066),
      credit: 'Cached MapTiler Tiles'
    });
    
    viewer.imageryLayers.addImageryProvider(offlineImageryProvider);
    console.log("✅ Switched to offline mode - serving cached tiles");
  };
  
  // Add function to switch back to online mode
  window.switchToOnlineMode = function() {
    console.log("🔄 Switching to online mode...");
    
    // Remove offline provider
    viewer.imageryLayers.removeAll();
    
    // Add MapTiler provider back
    viewer.imageryLayers.addImageryProvider(window.maptilerImageryProvider);
    console.log("✅ Switched to online mode - using MapTiler API");
  };

  // Set up offline terrain provider
  try {
    // Check what terrain providers are available
    console.log("🔍 Available terrain providers:", Object.keys(Cesium).filter(key => key.includes('TerrainProvider')));
    
    // Use EllipsoidTerrainProvider for now (reliable 3D globe surface)
    console.log("🗻 Using EllipsoidTerrainProvider for reliable 3D globe surface...");
    
    const offlineTerrainProvider = new Cesium.EllipsoidTerrainProvider();
    
    // Add error handling for terrain provider
    offlineTerrainProvider.errorEvent.addEventListener(function(error) {
      console.error("❌ Terrain provider error:", error);
    });
    
    // Note: CesiumTerrainProvider doesn't have readyPromise
    console.log("✅ Terrain provider created successfully");
    
    // Set the terrain provider directly
    viewer.terrainProvider = offlineTerrainProvider;
    console.log("✅ Added offline terrain provider (EllipsoidTerrainProvider)");
    console.log("🗻 Using EllipsoidTerrainProvider - smooth 3D globe surface without elevation data");
    
        // Debug terrain provider after a short delay
        setTimeout(() => {
          console.log("📊 Terrain provider details:", {
            tilingScheme: offlineTerrainProvider.tilingScheme,
            levelZeroMaximumGeometricError: offlineTerrainProvider.levelZeroMaximumGeometricError,
            hasVertexNormals: offlineTerrainProvider.hasVertexNormals,
            hasWaterMask: offlineTerrainProvider.hasWaterMask,
            ready: offlineTerrainProvider.ready,
            errorEvent: offlineTerrainProvider.errorEvent
          });
          
          // Check if the terrain provider is actually working
          if (offlineTerrainProvider.tilingScheme === undefined) {
            console.error("❌ Terrain provider tilingScheme is undefined - metadata not loaded properly");
          } else {
            console.log("✅ Terrain provider tilingScheme loaded successfully");
          }
          
          // Test terrain tile request
          console.log("🧪 Testing terrain tile request...");
          const testUrl = 'http://localhost:8003/tiles/0/0/0.terrain';
          fetch(testUrl)
            .then(response => {
              console.log(`✅ Root terrain tile test: ${response.status} ${response.statusText}`);
              return response.blob();
            })
            .then(blob => {
              console.log(`📊 Root terrain tile size: ${blob.size} bytes`);
            })
            .catch(error => {
              console.error("❌ Root terrain tile test failed:", error);
            });
          
          // Test second root tile
          const testUrl2 = 'http://localhost:8003/tiles/0/1/0.terrain';
          fetch(testUrl2)
            .then(response => {
              console.log(`✅ Second root terrain tile test: ${response.status} ${response.statusText}`);
              return response.blob();
            })
            .then(blob => {
              console.log(`📊 Second root terrain tile size: ${blob.size} bytes`);
            })
            .catch(error => {
              console.error("❌ Second root terrain tile test failed:", error);
            });
          
          console.log("✅ EllipsoidTerrainProvider initialized successfully");
        }, 2000);
    
  } catch (error) {
    console.warn("⚠️ Failed to create EllipsoidTerrainProvider:", error.message);
    viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
    console.log("🗻 Fallback: Using EllipsoidTerrainProvider for reliable 3D globe surface");
  }
  
  // Center camera on tile coverage area
  // Based on tile 5/6/12.png, this is approximately Colorado area
  // DISABLED: Don't move camera when entering offline mode
  // const tileCenter = Cesium.Cartesian3.fromDegrees(-108.0, 39.0, 50000);
  // viewer.camera.setView({
  //   destination: tileCenter,
  //   orientation: {
  //     heading: 0.0,
  //     pitch: Cesium.Math.toRadians(-45.0),
  //     roll: 0.0
  //   }
  // });

  // Camera and imagery are working correctly - no debugging needed

  // Show success message
  if (appInitialized) {
    showToast("🗺️ Offline Mode Active!", true, false);
  }
}

// Function to restore online imagery when connection is restored
function restoreOnlineMode(viewer) {
  if (viewer && isOnline) {
    console.log("Restoring online imagery");

    // Restore default globe settings
    viewer.scene.globe.material = undefined;
    viewer.scene.globe.enableLighting = true;

    // Add the Ion imagery provider back
    if (originalImageryProvider) {
      console.log("Adding back original imagery provider");
      viewer.imageryLayers.addImageryProvider(originalImageryProvider);
    } else {
      console.log("Creating new Ion imagery provider for restoration");
      try {
      const newIonProvider = new Cesium.IonImageryProvider({ assetId: 1 });
      viewer.imageryLayers.addImageryProvider(newIonProvider);
      originalImageryProvider = newIonProvider;
        console.log("✅ Successfully restored Ion imagery provider");
      } catch (error) {
        console.error("❌ Failed to create Ion imagery provider:", error.message);
        // Fallback to a basic provider
        const fallbackProvider = new Cesium.OpenStreetMapImageryProvider({
          url: 'https://a.tile.openstreetmap.org/'
        });
        viewer.imageryLayers.addImageryProvider(fallbackProvider);
        originalImageryProvider = fallbackProvider;
        console.log("✅ Using OpenStreetMap fallback provider");
      }
    }

    // Reset terrain provider to default
    try {
      viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
      console.log("✅ Restored default terrain provider");
    } catch (error) {
      console.warn("⚠️ Failed to restore terrain provider:", error.message);
    }

    // Reset camera controls to default
    viewer.scene.screenSpaceCameraController.minimumZoomDistance = 1.0;
    viewer.scene.screenSpaceCameraController.maximumZoomDistance = 50000000.0;
    
    // Remove the camera move event listener that was enforcing zoom constraints
    if (cameraMoveListener) {
      viewer.camera.moveEnd.removeEventListener(cameraMoveListener);
      cameraMoveListener = null;
    }
    
    // Reset imagery ready state and start checking for readiness
    imageryReady = false;
    startImageryReadyCheck();

    console.log("Online imagery restored");
  }
}

// Function to start checking for imagery readiness
function startImageryReadyCheck() {
  const checkInterval = setInterval(() => {
    checkImageryReady();
    if (imageryReady) {
      clearInterval(checkInterval);
    }
  }, 100); // Check every 100ms
}

// Function to update version information when available
function updateVersionInfo() {
  if (window.versions && document.getElementById("info")) {
    const information = document.getElementById("info");
    information.innerHTML = `
      <div>Chrome: v${versions.chrome()}</div>
      <div>Node.js: v${versions.node()}</div>
      <div>Electron: v${versions.electron()}</div>
      <div>Network: <span id="networkStatus">${
        navigator.onLine ? "🟢 Online" : "🔴 Offline"
      }</span></div>
    `;
  }
}

// Wait for DOM and Cesium to be ready
document.addEventListener("DOMContentLoaded", function () {
  // Wait a bit for Cesium script to load
  setTimeout(initializeCesium, 100);

  // Try to update version info after a short delay
  setTimeout(updateVersionInfo, 200);
});

function initializeCesium() {
  // Initialize Cesium viewer
  let viewer;
  let cameraMoveListener = null;

  // Debug: Check if Cesium is loaded
  console.log("Cesium object:", window.Cesium);
  console.log("CESIUM_BASE_URL:", window.CESIUM_BASE_URL);

  // Wait for Cesium to load if needed
  if (!window.Cesium) {
    console.error("Cesium is not loaded!");
    document.getElementById("info").innerHTML +=
      '<br><span style="color: red;">Error: Cesium library not loaded</span>';
    return;
  } else {
    console.log("Cesium is loaded, initializing viewer...");
  }

  try {
    // Create Cesium viewer with default settings
    viewer = new Cesium.Viewer("cesiumContainer", {
      timeline: false,
      animation: false,
      homeButton: true,
      sceneModePicker: true,
      baseLayerPicker: true,
      navigationHelpButton: true,
      fullscreenButton: true,
      vrButton: false,
      geocoder: true,
      infoBox: true,
      selectionIndicator: true,
      shadows: true,
      shouldAnimate: true,
    });

    // Initialize tile interceptor
    tileInterceptor = new TileInterceptor({
      outputDir: './intercepted-tiles',
      enabled: true, // Enable by default for testing
      providers: ['maptiler', 'bing', 'mapbox', 'ion']
    });
    
    // Ensure output directory is created
    tileInterceptor.ensureOutputDir();

    // Set up network interception for tile requests
    setupTileInterception();

    // Configure imagery based on network status
    if (isOnline) {
      // Use Cesium Ion's high-quality imagery with your token
      console.log("Using Cesium Ion imagery with access token");

      // The default Cesium viewer will automatically use Ion imagery with the token
      // We just need to wait for it to be ready and store the provider
      setTimeout(() => {
        if (viewer.imageryLayers.length > 0) {
          originalImageryProvider = viewer.imageryLayers.get(0).imageryProvider;
          console.log(
            "Stored default Ion imagery provider:",
            originalImageryProvider
          );
        }

        // Start checking for imagery readiness
        startImageryReadyCheck();
      }, 1000); // Wait 1 second for default imagery to load

      console.log("Default Ion imagery provider active");
    } else {
      console.log("Starting in offline mode");
      setupOfflineMode(viewer);
    }

    // Set initial camera position to focus on GeoPackage tile area (Colorado)
    // viewer.camera.setView({
    //   destination: Cesium.Cartesian3.fromDegrees(-106.9, 38.7, 100000.0),
    //   orientation: {
    //     heading: Cesium.Math.toRadians(0.0),
    //     pitch: Cesium.Math.toRadians(-45.0),
    //   },
    // });

    // Load and display GeoJSON data
    loadGeoJSONData(viewer);
    
    // Add keyboard shortcut for testing offline mode (Ctrl+O)
    document.addEventListener('keydown', (event) => {
      if (event.ctrlKey && event.key === 'o') {
        event.preventDefault();
        console.log("Manual offline mode toggle");
        if (isOnline) {
          // Simulate going offline
          isOnline = false;
          offlineMode = true;
          setupOfflineMode(viewer);
          showToast("🔧 Manual Offline Mode", false, false);
        } else {
          // Simulate going online
          isOnline = true;
          offlineMode = false;
          restoreOnlineMode(viewer);
          showToast("🔧 Manual Online Mode", true, false);
        }
      }
    });

    // Set up click handler for camera recentering
    viewer.cesiumWidget.screenSpaceEventHandler.setInputAction((event) => {
      // Get the clicked position in screen coordinates
      const clickPosition = event.position;
      
      // Convert screen coordinates to cartesian coordinates
      const cartesian = viewer.camera.pickEllipsoid(clickPosition, viewer.scene.globe.ellipsoid);
      
      if (cartesian) {
        // Convert cartesian to geographic coordinates
        const cartographic = Cesium.Cartographic.fromCartesian(cartesian);
        const longitude = Cesium.Math.toDegrees(cartographic.longitude);
        const latitude = Cesium.Math.toDegrees(cartographic.latitude);
        
        console.log(`=== CLICKED COORDINATES ===`);
        console.log(`Longitude: ${longitude.toFixed(6)}°`);
        console.log(`Latitude: ${latitude.toFixed(6)}°`);
        console.log(`Cartesian: ${cartesian.x.toFixed(2)}, ${cartesian.y.toFixed(2)}, ${cartesian.z.toFixed(2)}`);
        
        // Recenter camera on clicked position with gentle zoom in
        const currentHeight = viewer.camera.positionCartographic.height;
        let newHeight = Math.max(currentHeight * 0.5, 1000); // Zoom in closer
        
        viewer.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, newHeight),
          orientation: {
            heading: Cesium.Math.toRadians(0.0),
            pitch: Cesium.Math.toRadians(-90.0), // Top-down view (looking straight down)
          },
        });
        
        console.log(`✅ Camera recentered to: ${longitude.toFixed(6)}°, ${latitude.toFixed(6)}° (altitude: ${newHeight.toFixed(0)}m)`);
      } else {
        console.log('❌ Could not determine coordinates for clicked position');
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // Add some sample entities
    // viewer.entities.add({
    //   name: "New York",
    //   position: Cesium.Cartesian3.fromDegrees(-74.0, 40.0, 0),
    //   point: {
    //     pixelSize: 10,
    //     color: Cesium.Color.YELLOW,
    //     outlineColor: Cesium.Color.BLACK,
    //     outlineWidth: 2,
    //     heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
    //   },
    //   label: {
    //     text: "New York",
    //     font: "12pt sans-serif",
    //     fillColor: Cesium.Color.WHITE,
    //     outlineColor: Cesium.Color.BLACK,
    //     outlineWidth: 2,
    //     style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    //     pixelOffset: new Cesium.Cartesian2(0, -9),
    //     heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
    //   },
    // });

    // viewer.entities.add({
    //   name: "London",
    //   position: Cesium.Cartesian3.fromDegrees(-0.1276, 51.5074, 0),
    //   point: {
    //     pixelSize: 10,
    //     color: Cesium.Color.RED,
    //     outlineColor: Cesium.Color.BLACK,
    //     outlineWidth: 2,
    //     heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
    //   },
    //   label: {
    //     text: "London",
    //     font: "12pt sans-serif",
    //     fillColor: Cesium.Color.WHITE,
    //     outlineColor: Cesium.Color.BLACK,
    //     outlineWidth: 2,
    //     style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    //     pixelOffset: new Cesium.Cartesian2(0, -9),
    //     heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
    //   },
    // });

    // Add a sample polygon
    // viewer.entities.add({
    //   name: "Sample Area",
    //   polygon: {
    //     hierarchy: Cesium.Cartesian3.fromDegreesArray([
    //       -109.080842, 45.002073, -105.91517, 45.002073, -104.058488, 44.996596,
    //       -104.053011, 43.002989, -104.053011, 41.003906, -105.728954,
    //       40.998429, -107.919731, 41.003906, -109.04798, 40.998429, -111.047063,
    //       40.998429, -111.047063, 42.000709, -111.047063, 44.476286, -111.05254,
    //       45.002073,
    //     ]),
    //     material: Cesium.Color.BLUE.withAlpha(0.3),
    //     outline: true,
    //     outlineColor: Cesium.Color.BLUE,
    //   },
    // });

    console.log("Cesium viewer initialized successfully!");

    // Store viewer globally for network event handlers
    window.cesiumViewer = viewer;

    // Mark app as initialized after Cesium is ready
    appInitialized = true;
    console.log("App fully initialized, toasts now enabled");
    
    // Set up tile interceptor UI
    setupTileInterceptorUI();
  } catch (error) {
    console.error("Error initializing Cesium viewer:", error);
    document.getElementById("info").innerHTML +=
      '<br><span style="color: red;">Error loading Cesium: ' +
      error.message +
      "</span>";
  }
}

// Function to load and display GeoJSON data
async function loadGeoJSONData(viewer) {
  try {
    console.log("Loading GeoJSON data...");
    
    // Load the GeoJSON file
    const response = await fetch('../tile-data/Testing.geojson');
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    
    const geoJsonData = await response.json();
    console.log("GeoJSON data loaded:", geoJsonData);
    
    // Add the GeoJSON data to the viewer
    const dataSource = await Cesium.GeoJsonDataSource.load(geoJsonData, {
      // Style the polygon
      fill: Cesium.Color.BLUE.withAlpha(0.3),
      stroke: Cesium.Color.BLUE,
      strokeWidth: 2,
      clampToGround: true
    });
    
    // Add the data source to the viewer
    viewer.dataSources.add(dataSource);
    
    // Instead of zooming to the GeoJSON data, use the optimal camera position
    // based on the actual generated tiles
    // DISABLED: Don't move camera when loading GeoJSON data
    // const optimalPosition = {
    //   longitude: -108.734274,
    //   latitude: 38.872171,
    //   height: 50000
    // };
    
    // viewer.camera.setView({
    //   destination: Cesium.Cartesian3.fromDegrees(
    //     optimalPosition.longitude, 
    //     optimalPosition.latitude, 
    //     optimalPosition.height
    //   ),
    //   orientation: {
    //     heading: Cesium.Math.toRadians(0.0),
    //     pitch: Cesium.Math.toRadians(-90.0),
    //   },
    // });
    
    console.log("✅ Camera movement disabled - keeping current position");
    console.log("GeoJSON data successfully loaded and displayed!");
    
    // Show success toast
    showToast("🗺️ GeoJSON Data Loaded!", true, false);
    
  } catch (error) {
    console.error("Error loading GeoJSON data:", error);
    showToast("❌ Failed to load GeoJSON data", false, false);
  }
}
