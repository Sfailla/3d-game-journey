import * as THREE from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Assets } from '../assets/Assets'
import { createLights } from '../core/createLights'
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

export function createWorld(scene: THREE.Scene, assets: Assets): World {
    const lights = createLights(scene)

    let terrainRoot: THREE.Object3D | null = null
    let grass: Grass | null = null
    let pineTrees: PineTrees | null = null
    let character: Character | null = null
    let playerController: PlayerCharacterController | null = null

    let disposed = false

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
    const maskTex = assets.getTexture('grass-splat')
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

    const terrainGltf = assets.getGltf('terrain') as GLTF
    terrainRoot = terrainGltf.scene.clone(true)

    const applied = applyMaterialToMeshName(terrainRoot, 'Plane', terrainMaterial, {
        receiveShadow: true
    })

    if (applied === 0) {
        console.warn('No mesh named "Plane" found in terrain GLB; terrain material not applied')
    }

    scene.add(terrainRoot)

    const pillGeometry = new THREE.CapsuleGeometry(0.5, 2, 4, 8)
    const pillMaterial = new THREE.MeshStandardMaterial({ color: 0xff0000 })
    const pillMesh = new THREE.Mesh(pillGeometry, pillMaterial)
    pillMesh.position.set(0, 1, 0)
    // scene.add(pillMesh)

    if (enableTrees) {
        pineTrees = createPineTrees({
            scene,
            prototypeGltf: assets.getGltf('pine-prototype'),
            layoutGltf: assets.getGltf('pine-layout')
        })
    }

    character = createCharacter({
        scene,
        gltf: assets.getGltf('character'),
        idleClipName: 'IDLE',
        walkingClipName: 'WALKING',
        runningClipName: 'RUNNING',
        jumpingClipName: 'JUMP'
    })

    playerController = createPlayerCharacterController({ character })

    // Character height sampling uses the terrain mesh.
    character.setGroundRaycastRoot(terrainRoot, { groundMeshName: 'Plane' })

    // Spawn instanced grass where the *green* channel is painted.
    void (async () => {
        if (!enableGrass || grassInstanceCount <= 0) return
        if (disposed) return

        try {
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
        } catch (err) {
            console.error('Failed to spawn grass', err)
        }
    })()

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
            // maskTex is owned by Assets.

            pillMesh.geometry.dispose()
            ;(pillMesh.material as THREE.Material).dispose()
            // planeGeometry.dispose()
            // ;(gridMesh.material as THREE.Material).dispose()
        }
    }
}
