import type { AssetManifest } from './types'

/**
 * Start empty so the boilerplate runs even before you add files.
 *
 * Put your exported Blender levels and assets under `static/assets/...`
 * and reference them here with URLs like `/assets/levels/level-01.glb`.
 */
export const manifest: AssetManifest = {
    textures: [{ id: 'grass-splat', url: '/grass-splat.png' }],
    gltfs: [
        { id: 'terrain', url: '/test-game-area-1.glb' },
        { id: 'character', url: '/game-char-model.glb' },
        { id: 'pine-prototype', url: '/PINE_TREE.glb' },
        { id: 'pine-layout', url: '/trees_layout.glb' }
    ],
    audio: []

    // Example:
    // gltfs: [{ id: 'level-01', url: '/assets/levels/level-01.glb' }],
    // textures: [{ id: 'noise', url: '/assets/textures/noise.png' }],
    // audio: [{ id: 'music', url: '/assets/audio/ambient.ogg' }]
}
