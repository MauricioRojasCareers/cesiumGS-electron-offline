# CesiumGS Electron App

This is an Electron application that integrates CesiumGS 3D globe viewer.

## Features

- **3D Globe**: Interactive 3D Earth with terrain and imagery
- **Sample Data**: Pre-loaded with New York, London markers and a sample polygon
- **Navigation**: Mouse controls for zoom, pan, and rotate
- **Multiple Imagery**: OpenStreetMap imagery provider
- **Entity Management**: Add points, labels, and polygons to the globe

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Run the application:
   ```bash
   npm start
   ```

## Technical Details

### CesiumGS Integration

The app uses CesiumGS for 3D globe visualization with the following configuration:

- **Terrain**: World terrain provider for realistic elevation
- **Imagery**: OpenStreetMap tiles for base imagery
- **Controls**: Full navigation controls (home, scene mode, base layer picker)
- **Entities**: Sample markers and polygons to demonstrate capabilities

### Security Configuration

- **Content Security Policy**: Updated to allow Cesium assets and external imagery
- **Context Isolation**: Enabled for security
- **Node Integration**: Disabled for security
- **Web Security**: Enabled

### File Structure

- `main.js`: Electron main process with security settings
- `preload.js`: Context bridge for secure API exposure
- `index.html`: HTML with Cesium container and styling
- `renderer.js`: Cesium viewer initialization and sample data
- `package.json`: Dependencies including CesiumGS

## Usage

1. **Navigation**: Use mouse to rotate, zoom, and pan the globe
2. **Controls**: Use the toolbar buttons for home, scene mode, and layer selection
3. **Entities**: Click on markers to see information
4. **Terrain**: Tilt the view to see 3D terrain features

## Development

The app demonstrates:
- ES6 module imports in Electron
- CesiumGS viewer configuration
- Entity management (points, labels, polygons)
- Terrain and imagery providers
- Security best practices for Electron apps

## Dependencies

- `electron`: Desktop app framework
- `cesium`: 3D globe and mapping library
