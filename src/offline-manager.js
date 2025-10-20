#!/usr/bin/env node

/**
 * Offline Manager
 * Manages offline tile generation, caching, and serving
 * Integrates with Electron app for seamless offline/online switching
 */

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const OfflineTileGenerator = require("../generators/offline-tile-generator");
const EnhancedTileServer = require("../server/enhanced-tile-server");

class OfflineManager {
  constructor(options = {}) {
    this.appDir = options.appDir || __dirname;
    this.tileServer = null;
    this.tileGenerator = null;
    this.isOnline = true;
    this.offlineMode = false;
    this.boundaryFiles = options.boundaryFiles || [];
    this.generatedTilesDir = path.join(this.appDir, "generated-tiles");
    this.cacheDir = path.join(this.appDir, "tile-cache");

    // Configuration
    this.config = {
      tileServerPort: options.tileServerPort || 8080,
      minZoom: options.minZoom !== undefined ? options.minZoom : 5,
      maxZoom: options.maxZoom !== undefined ? options.maxZoom : 18,
      provider: options.provider || "maptiler",
      apiKey: options.apiKey || null,
      concurrency: options.concurrency || 5,
      enableCaching: options.enableCaching !== false,
      autoGenerate: options.autoGenerate !== false,
    };

    console.log(`🔧 OfflineManager config:`, this.config);

    // Ensure directories exist
    this.ensureDirectories();

    // Initialize components
    this.initializeTileGenerator();
    
    // Only initialize tile server if not being used externally
    if (!options.externalTileServer) {
      this.initializeTileServer();
    }
  }

  ensureDirectories() {
    const dirs = [this.generatedTilesDir, this.cacheDir];
    dirs.forEach((dir) => {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    });
  }

  initializeTileGenerator() {
    this.tileGenerator = new OfflineTileGenerator({
      outputDir: this.generatedTilesDir,
      minZoom: this.config.minZoom,
      maxZoom: this.config.maxZoom,
      provider: this.config.provider,
      apiKey: this.config.apiKey,
      concurrency: this.config.concurrency,
    });
  }

  initializeTileServer() {
    const interceptedTilesDir = path.join(this.appDir, "intercepted-tiles");
    const tileDirectories = [];
    
    // Add intercepted tiles first (highest priority)
    if (fs.existsSync(interceptedTilesDir)) {
      tileDirectories.push(interceptedTilesDir);
    }
    
    // Add generated tiles as fallback
    tileDirectories.push(this.generatedTilesDir);
    
    this.tileServer = new EnhancedTileServer({
      port: this.config.tileServerPort,
      tileDirectories: tileDirectories,
      fallbackProvider: this.config.provider,
      apiKey: this.config.apiKey,
      enableCaching: this.config.enableCaching,
    });
  }

  /**
   * Start the tile server
   */
  startTileServer() {
    if (!this.tileServer) {
      this.initializeTileServer();
    }

    return this.tileServer.start();
  }

  /**
   * Stop the tile server
   */
  stopTileServer() {
    if (this.tileServer) {
      // The server will handle graceful shutdown via SIGINT
      process.kill(process.pid, "SIGINT");
    }
  }

  /**
   * Generate tiles from boundary files
   */
  async generateTilesFromBoundaries(boundaryFiles = null) {
    const files = boundaryFiles || this.boundaryFiles;
    if (!files || files.length === 0) {
      throw new Error("No boundary files specified");
    }

    console.log(`🗺️  Generating tiles from ${files.length} boundary file(s)`);

    const results = [];

    for (const file of files) {
      try {
        console.log(`\n📁 Processing: ${file}`);

        console.log(
          `🔧 Passing zoom levels: minZoom=${this.config.minZoom}, maxZoom=${this.config.maxZoom}`
        );
        const result = await this.tileGenerator.generateTiles(file, {
          minZoom: this.config.minZoom,
          maxZoom: this.config.maxZoom,
          progressCallback: (completed, total, currentTile) => {
            const percent = Math.round((completed / total) * 100);
            console.log(
              `📈 Progress: ${completed}/${total} (${percent}%) - ${currentTile.z}/${currentTile.x}/${currentTile.y}`
            );
          },
        });

        results.push({
          file: file,
          success: true,
          result: result,
        });

        console.log(`✅ Successfully generated tiles from ${file}`);
      } catch (error) {
        console.error(
          `❌ Failed to generate tiles from ${file}:`,
          error.message
        );
        results.push({
          file: file,
          success: false,
          error: error.message,
        });
      }
    }

    return results;
  }

  /**
   * Check if tiles exist for given bounds
   */
  hasTilesForBounds(bounds, minZoom = null, maxZoom = null) {
    const zoomMin = minZoom || this.config.minZoom;
    const zoomMax = maxZoom || this.config.maxZoom;

    // Check if any tiles exist in the generated directory
    for (let zoom = zoomMin; zoom <= zoomMax; zoom++) {
      const zoomDir = path.join(this.generatedTilesDir, zoom.toString());
      if (fs.existsSync(zoomDir)) {
        const files = fs.readdirSync(zoomDir, { recursive: true });
        if (files.length > 0) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Get tile coverage information from previously generated tiles via ./scripts
   *
   * Currently grabbing the following information:
   * - Count number of generated tiles in ./generated-tiles directory (coverage.totalTiles)
   * - Grab the zoom levels from the ./generated-tiles directory (coverage.zoomLevels)
   * - Grab the bounds from the ./generated-tiles/metadata.json file (coverage.bounds)
   *
   */
  getTileCoverage() {
    const coverage = {
      generatedTiles: 0,
      interceptedTiles: 0,
      existingTiles: 0,
      totalTiles: 0,
      zoomLevels: [],
      bounds: null,
    };

    // Count generated tiles
    if (fs.existsSync(this.generatedTilesDir)) {
      const files = fs.readdirSync(this.generatedTilesDir, { recursive: true });
      coverage.generatedTiles = files.filter((file) =>
        file.endsWith(".png")
      ).length;
    }

    // Count intercepted tiles
    const interceptedTilesDir = path.join(this.appDir, "intercepted-tiles");
    if (fs.existsSync(interceptedTilesDir)) {
      try {
        const providers = fs.readdirSync(interceptedTilesDir);
        for (const provider of providers) {
          const providerPath = path.join(interceptedTilesDir, provider);
          if (fs.statSync(providerPath).isDirectory()) {
            const files = fs.readdirSync(providerPath, { recursive: true });
            coverage.interceptedTiles += files.filter((file) =>
              file.endsWith(".jpg") || file.endsWith(".png")
            ).length;
          }
        }
      } catch (error) {
        // Directory doesn't exist or can't be read
      }
    }

    coverage.totalTiles = coverage.generatedTiles + coverage.interceptedTiles + coverage.existingTiles;

    // Get zoom levels
    if (fs.existsSync(this.generatedTilesDir)) {
      const zoomDirs = fs
        .readdirSync(this.generatedTilesDir)
        .filter((item) =>
          fs.statSync(path.join(this.generatedTilesDir, item)).isDirectory()
        )
        .map((dir) => parseInt(dir))
        .filter((zoom) => !isNaN(zoom))
        .sort((a, b) => a - b);

      coverage.zoomLevels = zoomDirs;
    }

    // Try to get bounds from metadata
    const metadataPath = path.join(this.generatedTilesDir, "metadata.json");
    if (fs.existsSync(metadataPath)) {
      try {
        const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
        coverage.bounds = metadata.bounds;
      } catch (error) {
        console.warn("Could not parse metadata:", error.message);
      }
    }

    return coverage;
  }

  /**
   * Set online/offline mode
   */
  setOnlineMode(isOnline) {
    this.isOnline = isOnline;
    this.offlineMode = !isOnline;

    console.log(`🌐 Mode changed: ${isOnline ? "Online" : "Offline"}`);

    if (this.offlineMode) {
      this.ensureTileServerRunning();
    }
  }

  /**
   * Ensure tile server is running
   */
  ensureTileServerRunning() {
    if (!this.tileServer) {
      this.startTileServer();
    }
  }

  /**
   * Auto-generate tiles if needed
   */
  async autoGenerateTilesIfNeeded() {
    if (!this.config.autoGenerate) return;

    const coverage = this.getTileCoverage();

    if (coverage.totalTiles === 0 && this.boundaryFiles.length > 0) {
      console.log("🔄 No tiles found, auto-generating from boundary files...");
      try {
        await this.generateTilesFromBoundaries();
        console.log("✅ Auto-generation complete");
      } catch (error) {
        console.error("❌ Auto-generation failed:", error.message);
      }
    }
  }

  /**
   * Get server status
   */
  getStatus() {
    return {
      isOnline: this.isOnline,
      offlineMode: this.offlineMode,
      tileServerRunning: this.tileServer !== null,
      tileServerPort: this.config.tileServerPort,
      coverage: this.getTileCoverage(),
      config: this.config,
    };
  }

  /**
   * Update configuration
   */
  updateConfig(newConfig) {
    this.config = { ...this.config, ...newConfig };

    // Reinitialize components if needed
    if (
      newConfig.provider ||
      newConfig.apiKey ||
      newConfig.minZoom ||
      newConfig.maxZoom
    ) {
      this.initializeTileGenerator();
    }

    if (newConfig.tileServerPort || newConfig.enableCaching) {
      this.initializeTileServer();
    }
  }

  /**
   * Clean up old tiles
   */
  cleanupOldTiles(maxAge = 7 * 24 * 60 * 60 * 1000) {
    // 7 days default
    const cutoffTime = Date.now() - maxAge;
    let deletedCount = 0;

    if (fs.existsSync(this.generatedTilesDir)) {
      const files = fs.readdirSync(this.generatedTilesDir, { recursive: true });

      files.forEach((file) => {
        const filePath = path.join(this.generatedTilesDir, file);
        const stats = fs.statSync(filePath);

        if (stats.mtime.getTime() < cutoffTime) {
          fs.unlinkSync(filePath);
          deletedCount++;
        }
      });
    }

    console.log(`🧹 Cleaned up ${deletedCount} old tiles`);
    return deletedCount;
  }

  /**
   * Export configuration
   */
  exportConfig() {
    const configPath = path.join(this.appDir, "offline-config.json");
    const config = {
      ...this.config,
      boundaryFiles: this.boundaryFiles,
      generatedTilesDir: this.generatedTilesDir,
      cacheDir: this.cacheDir,
      exported: new Date().toISOString(),
    };

    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    return configPath;
  }

  /**
   * Import configuration
   */
  importConfig(configPath) {
    if (!fs.existsSync(configPath)) {
      throw new Error(`Config file not found: ${configPath}`);
    }

    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    this.boundaryFiles = config.boundaryFiles || [];
    this.generatedTilesDir = config.generatedTilesDir || this.generatedTilesDir;
    this.cacheDir = config.cacheDir || this.cacheDir;

    this.updateConfig(config);

    console.log(`📥 Configuration imported from ${configPath}`);
  }
}

module.exports = OfflineManager;
