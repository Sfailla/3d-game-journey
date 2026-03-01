import * as THREE from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'

export type PineTrees = {
    dispose: () => void
}

type CreatePineTreesParams = {
    scene: THREE.Scene
    prototypeGltf: GLTF
    layoutGltf: GLTF
    emptyPrefix?: string
    castShadow?: boolean
    receiveShadow?: boolean
}

export function createPineTrees(params: CreatePineTreesParams): PineTrees {
    const {
        scene,
        prototypeGltf,
        layoutGltf,
        emptyPrefix = 'PINE_TREE',
        castShadow = true,
        receiveShadow = false
    } = params

    let disposed = false
    let instanced: THREE.InstancedMesh | null = null

    const disposeInstanced = (mesh: THREE.InstancedMesh) => {
        mesh.removeFromParent()
        // Geometry is cloned per-instanced-mesh so we can safely dispose it.
        mesh.geometry.dispose()
    }

    try {
        let pineMesh: THREE.Mesh | null = null
        prototypeGltf.scene.traverse(object => {
            if (pineMesh) return
            if (!(object instanceof THREE.Mesh)) return
            pineMesh = object
        })

        if (!pineMesh) throw new Error('No mesh found in pine prototype GLTF')

        const pineMaterial = Array.isArray(pineMesh.material)
            ? pineMesh.material[0]
            : pineMesh.material
        if (!pineMaterial) throw new Error('No material found on pine prototype mesh')

        layoutGltf.scene.updateMatrixWorld(true)

        const placements: THREE.Matrix4[] = []
        layoutGltf.scene.traverse(node => {
            if (!node.name.startsWith(emptyPrefix)) return
            if (node instanceof THREE.Mesh) return
            placements.push(node.matrixWorld.clone())
        })

        if (import.meta.env.DEV) {
            console.log('[pine] placements', placements.length)

            const pos = pineMesh.geometry.getAttribute('position') as THREE.BufferAttribute | null
            const index = pineMesh.geometry.getIndex()
            const verts = pos?.count ?? 0
            const tris = index ? index.count / 3 : verts / 3
            console.log('[pine] geometry', { verts, tris })
            console.log('[pine] material', {
                type: pineMaterial.type,
                transparent: pineMaterial.transparent,
                side: pineMaterial.side
            })
        }

        if (placements.length === 0) {
            console.warn(
                `No '${emptyPrefix}.*' empties found in pine layout GLTF; skipping instanced pine trees.`
            )
        } else {
            // Clone geometry so per-instanced attributes (instanceMatrix) are not shared.
            const instancedGeometry = pineMesh.geometry.clone()

            const nextInstanced = new THREE.InstancedMesh(
                instancedGeometry,
                pineMaterial,
                placements.length
            )
            nextInstanced.name = 'PINE_TREES_INSTANCED'

            for (let i = 0; i < placements.length; i++) {
                nextInstanced.setMatrixAt(i, placements[i])
            }
            nextInstanced.instanceMatrix.needsUpdate = true

            nextInstanced.castShadow = castShadow
            nextInstanced.receiveShadow = receiveShadow

            if (!disposed) {
                if (instanced) disposeInstanced(instanced)
                instanced = nextInstanced
                scene.add(instanced)
            } else {
                disposeInstanced(nextInstanced)
            }
        }
    } catch (err) {
        console.error('Failed to spawn pine trees', err)
    }

    return {
        dispose() {
            disposed = true

            if (instanced) {
                disposeInstanced(instanced)
                instanced = null
            }
        }
    }
}
