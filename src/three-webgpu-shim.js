// The game aliases `three` to the WebGPU build. 3d-tiles-renderer still imports
// WebGLRenderer from `three`, so re-export it from the same Three source tree.
export * from 'three/src/Three.WebGPU.js'
export { WebGLRenderer } from 'three/src/renderers/WebGLRenderer.js'
