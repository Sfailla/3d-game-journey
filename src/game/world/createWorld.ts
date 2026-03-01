import * as THREE from 'three'
import { createLights } from '../core/createLights'
import { createLoaders } from '../loaders/createLoaders'
import { createSplatChannelSolidColorMaterial } from '../materials/createSplatChannelSolidColorMaterial'
import { applyMaterialToMeshName } from './applyMaterialToMeshName'
import { type Character, createCharacter } from './objects/character/createCharacter'
import {
    type PlayerCharacterController,
    createPlayerCharacterController
} from './objects/character/createPlayerCharacterController'
import { type Grass } from './objects/grass/createGrass'
import { type PineTrees, createPineTrees } from './objects/trees/createPineTrees'
import { spawnGrassFromSplatMask } from './spawnGrassFromSplatMask'

export type World = {
    update: (camera: THREE.Camera, deltaSeconds: number) => void
    getCameraFollowTarget: () => THREE.Object3D | null
    dispose: () => void
}

export function createWorld(scene: THREE.Scene): World {
    const lights = createLights(scene)

    const { gltfLoader, textureLoader } = createLoaders()

    let terrainRoot: THREE.Object3D | null = null
    let grass: Grass | null = null
    let pineTrees: PineTrees | null = null
    let character: Character | null = null
    let playerController: PlayerCharacterController | null = null

    let disposed = false

    const disposeMaterial = (mat: THREE.Material) => {
        // Dispose any textures the material owns.
        const matRecord = mat as unknown as Record<string, unknown>
        for (const value of Object.values(matRecord)) {
            if (value instanceof THREE.Texture) value.dispose()
        }
        mat.dispose()
    }

    const devParams =
        import.meta.env.DEV && typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search)
            : null

    const enableGrass = !devParams?.has('nograss')
    const enableTrees = !devParams?.has('notrees')

    const grassCountParam = devParams?.get('grass')
    const grassCountOverride = grassCountParam ? Number(grassCountParam) : null
    const grassInstanceCount =
        grassCountOverride && Number.isFinite(grassCountOverride) && grassCountOverride >= 0
            ? Math.floor(grassCountOverride)
            : 15000

    // Mask texture is still required to know WHERE the R-channel is painted.
    // This just avoids exporting separate “albedo” textures from Blender.
    const maskTex = textureLoader.load('/grass-splat.png')
    maskTex.colorSpace = THREE.NoColorSpace
    maskTex.wrapS = maskTex.wrapT = THREE.RepeatWrapping
    // glTF UVs + TextureLoader defaults can cause a vertical mismatch.
    // Setting flipY=false typically aligns the image to the mesh UVs.
    maskTex.flipY = false

    // If the mask appears mirrored / on the wrong side, flip UVs here.
    // Your screenshot describes a 180° mismatch (upside down + opposite side),
    // so we flip U, and the flipY=false above handles V.
    const maskFlipU = false
    const maskFlipV = false

    // Requested solid colors:
    // - black (mask.r=0) => #3DC841FF
    // - red   (mask.r=1) => #D6A44EFF
    const terrainMaterial = createSplatChannelSolidColorMaterial({
        maskTex,
        channel: 'r',
        color0: '#3DC841FF',
        color1: '#D6A44EFF',
        flipU: maskFlipU,
        flipV: maskFlipV,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 1.0
    })

    void (async () => {
        try {
            const gltf = await gltfLoader.loadAsync('/test-game-area-1.glb')
            if (disposed) {
                // World was destroyed before load completed.
                gltf.scene.traverse(obj => {
                    if (!(obj instanceof THREE.Mesh)) return
                    obj.geometry?.dispose()
                    const mat = obj.material
                    if (Array.isArray(mat)) mat.forEach(m => disposeMaterial(m))
                    else if (mat) disposeMaterial(mat)
                })
                return
            }
            terrainRoot = gltf.scene

            // Character height sampling uses the terrain mesh once it's available.
            character?.setGroundRaycastRoot(terrainRoot, { groundMeshName: 'Plane' })

            const applied = applyMaterialToMeshName(terrainRoot, 'Plane', terrainMaterial, {
                receiveShadow: true
            })

            if (applied === 0) {
                console.warn('No mesh named "Plane" found in GLB; terrain material not applied')
            }

            // Spawn instanced grass where the *green* channel is painted.
            if (enableGrass && grassInstanceCount > 0) {
                grass?.dispose()
                grass = await spawnGrassFromSplatMask({
                    scene,
                    terrainRoot,
                    terrainMeshName: 'Plane',
                    maskTex,
                    channel: 'g',
                    threshold: 0.5,
                    flipU: maskFlipU,
                    flipV: maskFlipV,
                    instanceCount: grassInstanceCount,
                    grassOptions: {
                        bladeWidth: 0.7,
                        bladeHeight: 0.5,
                        enableDevDebugBlade: false
                    }
                })
            } else {
                grass?.dispose()
                grass = null
            }

            scene.add(terrainRoot)
        } catch (err) {
            console.error('Failed to load terrain GLB', err)
        }
    })()

    const pillGeometry = new THREE.CapsuleGeometry(0.5, 2, 4, 8)
    const pillMaterial = new THREE.MeshStandardMaterial({ color: 0xff0000 })
    const pillMesh = new THREE.Mesh(pillGeometry, pillMaterial)
    pillMesh.position.set(0, 1, 0)
    // scene.add(pillMesh)

    if (enableTrees) {
        pineTrees = createPineTrees({ scene, gltfLoader })
    }

    character = createCharacter({
        scene,
        gltfLoader,
        url: '/game-char-model.glb',
        idleClipName: 'IDLE',
        walkingClipName: 'WALKING'
    })

    playerController = createPlayerCharacterController({ character })

    // If terrain already loaded (e.g. hot reload), hook it immediately.
    if (terrainRoot) {
        character.setGroundRaycastRoot(terrainRoot, { groundMeshName: 'Plane' })
    }

    return {
        update(camera: THREE.Camera, deltaSeconds: number) {
            grass?.update(camera)
            playerController?.update(camera)
            character?.update(deltaSeconds)
        },
        getCameraFollowTarget() {
            return character?.getObject3D() ?? null
        },
        dispose() {
            disposed = true
            lights.dispose()

            if (terrainRoot) {
                scene.remove(terrainRoot)
                terrainRoot.traverse(obj => {
                    if (obj instanceof THREE.Mesh) obj.geometry?.dispose()
                })
                terrainRoot = null
            }

            if (grass) {
                grass.dispose()
                grass = null
            }

            pineTrees?.dispose()
            pineTrees = null

            playerController?.dispose()
            playerController = null

            character?.dispose()
            character = null

            terrainMaterial.dispose()
            maskTex.dispose()

            pillMesh.geometry.dispose()
            ;(pillMesh.material as THREE.Material).dispose()
            // planeGeometry.dispose()
            // ;(gridMesh.material as THREE.Material).dispose()
        }
    }
}
