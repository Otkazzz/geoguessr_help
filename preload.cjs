const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('geoApi', {
  analyzeImage: (payload) => ipcRenderer.invoke('analyze-image', payload),
  saveValidation: (payload) => ipcRenderer.invoke('save-validation', payload),
  geocodePlace: (payload) => ipcRenderer.invoke('geocode-place', payload),
});
