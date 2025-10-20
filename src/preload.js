const { contextBridge, ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

console.log('🔧 Preload script loaded');

// Expose protected methods that allow the renderer process to use
// the Node.js APIs without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  // File system operations
  writeFile: (filePath, data) => {
    return new Promise((resolve, reject) => {
      fs.writeFile(filePath, data, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  },
  
  readFile: (filePath) => {
    return new Promise((resolve, reject) => {
      fs.readFile(filePath, (err, data) => {
        if (err) reject(err);
        else resolve(data);
      });
    });
  },
  
  existsSync: (filePath) => fs.existsSync(filePath),
  
  mkdirSync: (dirPath, options) => fs.mkdirSync(dirPath, options),
  
  rmSync: (dirPath, options) => fs.rmSync(dirPath, options),
  
  // Path operations
  join: (...args) => path.join(...args),
  
  // Buffer operations
  Buffer: Buffer,
  
  // IPC communication
  sendMessage: (channel, data) => ipcRenderer.send(channel, data),
  
  onMessage: (channel, callback) => {
    ipcRenderer.on(channel, callback);
  }
});

console.log('🔧 Electron API exposed to renderer');