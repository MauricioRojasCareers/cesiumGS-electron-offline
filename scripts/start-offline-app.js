#!/usr/bin/env node

/**
 * Startup Script for Offline Electron App
 * Starts the enhanced tile server and then launches the Electron app
 */

const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const EnhancedTileServer = require("../server/enhanced-tile-server");
const OfflineManager = require("../src/offline-manager");

class OfflineAppLauncher {
  constructor() {
    this.tileServer = null;
    this.electronProcess = null;
    this.offlineManager = null;
    this.isShuttingDown = false;
  }

  async start() {
    console.log("🚀 Starting Offline Electron App...\n");

    try {
      // Initialize offline manager
      console.log("📋 Initializing offline manager...");
        this.offlineManager = new OfflineManager({
          boundaryFiles: ["./tile-data/Testing.geojson"],
          provider: "maptiler",
          minZoom: 5,
          maxZoom: 18,
          autoGenerate: false, // Disable auto-generation since we have existing tiles
          externalTileServer: true, // Use external tile server instead of internal one
        });

      // Check if we need to generate tiles
      const coverage = this.offlineManager.getTileCoverage();
      if (coverage.totalTiles === 0) {
        console.log("🔄 No tiles found, generating from boundary files...");
        await this.offlineManager.generateTilesFromBoundaries();
      } else {
        console.log(`📊 Found ${coverage.totalTiles} existing tiles`);
      }

      // Start enhanced tile server
      console.log("🗺️  Starting enhanced tile server...");
      this.tileServer = new EnhancedTileServer({
        port: 8080,
        tileDirectories: [
          "./intercepted-tiles", // Cached MapTiler tiles (highest priority)
          "./generated-tiles-backup-20251019-130732", // Backup tiles
          "./generated-tiles",   // Generated tiles (fallback)
        ],
        fallbackProvider: 'maptiler', // Use MapTiler as fallback for missing tiles
        apiKey: 'BCi1tdhNlNN9lk1RLMOk', // MapTiler API key
        enableCaching: true,
      });

      this.tileServer.start();

      // Wait a moment for server to start
      await new Promise((resolve) => setTimeout(resolve, 2000));

      // Start Electron app
      console.log("⚡ Starting Electron app...");
      this.startElectron();

      // Set up graceful shutdown
      this.setupGracefulShutdown();

      console.log("\n✅ Offline app is running!");
      console.log("🌐 Tile server: http://localhost:8080");
      console.log("📱 Electron app should open shortly");
      console.log("💡 Press Ctrl+C to stop everything\n");
    } catch (error) {
      console.error("❌ Failed to start offline app:", error.message);
      process.exit(1);
    }
  }

  startElectron() {
    const electronPath = path.join(
      __dirname,
      "..",
      "node_modules",
      ".bin",
      "electron"
    );
    const mainFile = path.join(__dirname, "..", "src", "main.js");

    this.electronProcess = spawn(electronPath, [mainFile], {
      stdio: "inherit",
      cwd: path.join(__dirname, ".."),
    });

    this.electronProcess.on("error", (error) => {
      console.error("❌ Electron process error:", error.message);
    });

    this.electronProcess.on("exit", (code) => {
      console.log(`📱 Electron app exited with code ${code}`);
      if (!this.isShuttingDown) {
        this.shutdown();
      }
    });
  }

  setupGracefulShutdown() {
    const shutdown = () => {
      if (this.isShuttingDown) return;
      this.isShuttingDown = true;

      console.log("\n🛑 Shutting down offline app...");

      if (this.electronProcess) {
        console.log("📱 Stopping Electron app...");
        this.electronProcess.kill("SIGTERM");
      }

      if (this.tileServer) {
        console.log("🗺️  Stopping tile server...");
        // The tile server will handle its own shutdown via SIGINT
      }

      setTimeout(() => {
        console.log("✅ Shutdown complete");
        process.exit(0);
      }, 2000);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  }

  shutdown() {
    if (this.isShuttingDown) return;
    this.isShuttingDown = true;

    console.log("\n🛑 Shutting down...");

    if (this.electronProcess) {
      this.electronProcess.kill("SIGTERM");
    }

    process.exit(0);
  }
}

// Check if required files exist
const requiredFiles = [
  { name: "main.js", path: path.join(__dirname, "..", "src", "main.js") },
  { name: "renderer.js", path: path.join(__dirname, "..", "src", "renderer.js") },
  { name: "package.json", path: path.join(__dirname, "..", "package.json") }
];

for (const file of requiredFiles) {
  if (!fs.existsSync(file.path)) {
    console.error(`❌ Required file not found: ${file.name}`);
    process.exit(1);
  }
}

// Start the app
const launcher = new OfflineAppLauncher();
launcher.start();
