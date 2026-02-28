import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export type PineTrees = {
    dispose: () => void
}

type CreatePineTreesParams = {
    scene: THREE.Scene
    gltfLoader: GLTFLoader
    prototypeUrl?: string
    layoutUrl?: string
    emptyPrefix?: string
    castShadow?: boolean
    receiveShadow?: boolean
}

function disposeMaterial(material: THREE.Material) {
    const materialRecord = material as unknown as Record<string, unknown>
    for (const value of Object.values(materialRecord)) {
        if (value instanceof THREE.Texture) value.dispose()
    }

    material.dispose()
}

function disposeSceneMaterialsAndGeometries(root: THREE.Object3D) {
    root.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return

        obj.geometry?.dispose()

        const mat = obj.material
        if (!mat) return

        if (Array.isArray(mat)) mat.forEach(disposeMaterial)
        else disposeMaterial(mat)
    })
}

export function createPineTrees(params: CreatePineTreesParams): PineTrees {
    const {
        scene,
        gltfLoader,
        prototypeUrl = '/PINE_TREE.glb',
        layoutUrl = '/trees_layout.glb',
        emptyPrefix = 'PINE_TREE',
        castShadow = true,
        receiveShadow = false
    } = params

    let disposed = false
    let instanced: THREE.InstancedMesh | null = null

    const disposeInstanced = (mesh: THREE.InstancedMesh) => {
        mesh.removeFromParent()
        mesh.geometry.dispose()

        const mat = mesh.material
        if (Array.isArray(mat)) mat.forEach(disposeMaterial)
        else disposeMaterial(mat)
    }

    void (async () => {
        try {
            const pineGltf = await gltfLoader.loadAsync(prototypeUrl)
            if (disposed) {
                disposeSceneMaterialsAndGeometries(pineGltf.scene)
                return
            }

            let pineMesh: THREE.Mesh | null = null
            pineGltf.scene.traverse(object => {
                if (pineMesh) return
                if (!(object instanceof THREE.Mesh)) return
                pineMesh = object
            })

            if (!pineMesh) throw new Error(`No mesh found in ${prototypeUrl}`)

            const pineMaterial = Array.isArray(pineMesh.material)
                ? pineMesh.material[0]
                : pineMesh.material
            if (!pineMaterial) throw new Error('No material found on pine prototype mesh')

            const layoutGltf = await gltfLoader.loadAsync(layoutUrl)
            if (disposed) {
                disposeSceneMaterialsAndGeometries(pineGltf.scene)
                disposeSceneMaterialsAndGeometries(layoutGltf.scene)
                return
            }

            layoutGltf.scene.updateMatrixWorld(true)

            const placements: THREE.Matrix4[] = []
            layoutGltf.scene.traverse(node => {
                if (!node.name.startsWith(emptyPrefix)) return
                if (node instanceof THREE.Mesh) return
                placements.push(node.matrixWorld.clone())
            })

            // Layout is only used to harvest transforms.
            disposeSceneMaterialsAndGeometries(layoutGltf.scene)

            if (import.meta.env.DEV) {
                console.log('[pine] placements', placements.length)

                const pos = pineMesh.geometry.getAttribute(
                    'position'
                ) as THREE.BufferAttribute | null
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
                    `No '${emptyPrefix}.*' empties found in ${layoutUrl}; skipping instanced pine trees.`
                )
                return
            }

            const nextInstanced = new THREE.InstancedMesh(
                pineMesh.geometry,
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

            if (disposed) {
                disposeInstanced(nextInstanced)
                return
            }

            if (instanced) disposeInstanced(instanced)

            instanced = nextInstanced
            scene.add(instanced)
        } catch (err) {
            console.error('Failed to spawn pine trees', err)
        }
    })()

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
