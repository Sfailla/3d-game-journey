import * as THREE from 'three'

export type ApplyMaterialToMeshNameOptions = {
    /** Set `mesh.receiveShadow` on matched meshes. */
    receiveShadow?: boolean
}

export function applyMaterialToMeshName(
    root: THREE.Object3D,
    meshName: string,
    material: THREE.Material,
    options: ApplyMaterialToMeshNameOptions = {}
) {
    const { receiveShadow } = options

    let applied = 0

    root.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return
        if (obj.name !== meshName) return

        obj.material = material
        if (typeof receiveShadow === 'boolean') obj.receiveShadow = receiveShadow
        applied++
    })

    return applied
}
