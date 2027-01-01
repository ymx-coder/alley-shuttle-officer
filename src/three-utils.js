// Shared Three.js BufferGeometryUtils wrapper backed by CDN-first + local fallback.
import { loadAddon } from './three-runtime.js';

const utils = await loadAddon('utils/BufferGeometryUtils.js');

export const mergeGeometries = utils.mergeGeometries;
export const mergeVertices = utils.mergeVertices;
export default utils;
