#!/usr/bin/env node

const { spawn } = require('child_process');
const path = require('path');

console.log('🚀 Starting Offline Electron App with Terrain Server...');

// Start the main tile server
const tileServer = spawn('node', ['start-offline-app.js'], {
  stdio: 'inherit',
  cwd: __dirname
});

// Start the terrain server
const terrainServer = spawn('npx', ['http-server', './generated-terrain', '-p', '8003', '--cors'], {
  stdio: 'inherit',
  cwd: __dirname
});

// Handle cleanup
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down all servers...');
  tileServer.kill('SIGINT');
  terrainServer.kill('SIGINT');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Shutting down all servers...');
  tileServer.kill('SIGTERM');
  terrainServer.kill('SIGTERM');
  process.exit(0);
});

// Handle server exits
tileServer.on('exit', (code) => {
  console.log(`📱 Tile server exited with code ${code}`);
  if (code !== 0) {
    terrainServer.kill();
    process.exit(code);
  }
});

terrainServer.on('exit', (code) => {
  console.log(`🗻 Terrain server exited with code ${code}`);
  if (code !== 0) {
    tileServer.kill();
    process.exit(code);
  }
});

console.log('✅ Both servers started!');
console.log('🌐 Tile server: http://localhost:8080');
console.log('🗻 Terrain server: http://localhost:8003');
console.log('💡 Press Ctrl+C to stop everything');
