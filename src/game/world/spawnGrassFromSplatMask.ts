import * as THREE from 'three'
import { createGrass, type CreateGrassOptions, type Grass } from './objects/grass/createGrass'

export type SplatChannel = 'r' | 'g' | 'b' | 'a'

export type SpawnGrassFromSplatMaskOptions = {
    scene: THREE.Scene
    terrainRoot: THREE.Object3D
    terrainMeshName: string
    maskTex: THREE.Texture
    channel: SplatChannel
    threshold?: number
    flipU?: boolean
    flipV?: boolean
    instanceCount?: number
    maxAttemptsFactor?: number
    /** Offset above surface to avoid z-fighting. */
    surfaceOffsetY?: number
    grassOptions?: Omit<CreateGrassOptions, 'instanceOffsets' | 'instanceScales' | 'instanceRands'>
}

function waitForHtmlImage(img: HTMLImageElement) {
    if (img.complete && img.naturalWidth > 0) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
        const onLoad = () => {
            cleanup()
            resolve()
        }
        const onError = () => {
            cleanup()
            reject(new Error('Failed to load mask texture image'))
        }
        const cleanup = () => {
            img.removeEventListener('load', onLoad)
            img.removeEventListener('error', onError)
        }

        img.addEventListener('load', onLoad)
        img.addEventListener('error', onError)
    })
}

async function getTexturePixels(tex: THREE.Texture) {
    const image = tex.image as HTMLImageElement | ImageBitmap | undefined
    if (!image) throw new Error('maskTex.image is not available')

    if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
        // ok
    } else if (typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement) {
        await waitForHtmlImage(image)
    }

    const width = (image as any).width
    const height = (image as any).height

    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context not available')

    canvas.width = width
    canvas.height = height
    ctx.drawImage(image as any, 0, 0)
    const pixels = ctx.getImageData(0, 0, width, height).data

    return { pixels, width, height }
}

export async function spawnGrassFromSplatMask(
    options: SpawnGrassFromSplatMaskOptions
): Promise<Grass | null> {
    const {
        scene,
        terrainRoot,
        terrainMeshName,
        maskTex,
        channel,
        threshold = 0.5,
        flipU = false,
        flipV = false,
        instanceCount = 12000,
        maxAttemptsFactor = 40,
        surfaceOffsetY = 0.01,
        grassOptions = {}
    } = options

    let terrainMesh: THREE.Mesh | null = null
    terrainRoot.traverse(obj => {
        if (terrainMesh) return
        if (!(obj instanceof THREE.Mesh)) return
        if (obj.name !== terrainMeshName) return
        terrainMesh = obj
    })

    if (!terrainMesh) {
        console.warn(`Grass not spawned: no mesh named "${terrainMeshName}" found`)
        return null
    }

    const geometry = terrainMesh.geometry
    const positionAttr = geometry.getAttribute('position') as THREE.BufferAttribute | null
    const uvAttr = geometry.getAttribute('uv') as THREE.BufferAttribute | null
    const indexAttr = geometry.getIndex()

    if (!positionAttr || !uvAttr) {
        console.warn('Grass not spawned: terrain mesh missing position/uv attributes')
        return null
    }

    const { pixels, width, height } = await getTexturePixels(maskTex)

    const channelOffset = channel === 'r' ? 0 : channel === 'g' ? 1 : channel === 'b' ? 2 : 3
    const sampleChannel01 = (u: number, v: number) => {
        // Wrap to 0..1
        u = u - Math.floor(u)
        v = v - Math.floor(v)

        if (flipU) u = 1 - u
        if (flipV) v = 1 - v

        const x = Math.min(width - 1, Math.max(0, Math.floor(u * (width - 1))))
        // Align with the material sampling used for glTF textures (typically `texture.flipY = false`).
        // In that setup, v=0 maps to the *top* row of the image.
        const y = Math.min(height - 1, Math.max(0, Math.floor(v * (height - 1))))
        const idx = (y * width + x) * 4
        return pixels[idx + channelOffset] / 255
    }

    const indexArray = indexAttr?.array as Uint16Array | Uint32Array | undefined
    const triCount = indexArray ? indexArray.length / 3 : positionAttr.count / 3
    if (triCount <= 0) {
        console.warn('Grass not spawned: no triangles found')
        return null
    }

    // Precompute triangle areas for weighted sampling.
    const cumulative = new Float32Array(triCount)
    let totalArea = 0

    const a = new THREE.Vector3()
    const b = new THREE.Vector3()
    const c = new THREE.Vector3()
    const ab = new THREE.Vector3()
    const ac = new THREE.Vector3()

    const getVertex = (i: number, target: THREE.Vector3) => {
        target.set(positionAttr.getX(i), positionAttr.getY(i), positionAttr.getZ(i))
    }

    for (let t = 0; t < triCount; t++) {
        const i0 = indexArray ? indexArray[t * 3 + 0] : t * 3 + 0
        const i1 = indexArray ? indexArray[t * 3 + 1] : t * 3 + 1
        const i2 = indexArray ? indexArray[t * 3 + 2] : t * 3 + 2

        getVertex(i0, a)
        getVertex(i1, b)
        getVertex(i2, c)

        ab.subVectors(b, a)
        ac.subVectors(c, a)
        const area = ab.cross(ac).length() * 0.5
        totalArea += area
        cumulative[t] = totalArea
    }

    const pickTriangle = () => {
        const r = Math.random() * totalArea
        let lo = 0
        let hi = cumulative.length - 1
        while (lo < hi) {
            const mid = (lo + hi) >> 1
            if (r <= cumulative[mid]) hi = mid
            else lo = mid + 1
        }
        return lo
    }

    const offsets = new Float32Array(instanceCount * 3)
    const scales = new Float32Array(instanceCount)
    const rands = new Float32Array(instanceCount)

    const uvA = new THREE.Vector2()
    const uvB = new THREE.Vector2()
    const uvC = new THREE.Vector2()
    const uvP = new THREE.Vector2()

    const getUv = (i: number, target: THREE.Vector2) => {
        target.set(uvAttr.getX(i), uvAttr.getY(i))
    }

    terrainMesh.updateWorldMatrix(true, false)
    const worldPos = new THREE.Vector3()

    let placed = 0
    let attempts = 0
    const maxAttempts = instanceCount * maxAttemptsFactor

    while (placed < instanceCount && attempts < maxAttempts) {
        attempts++
        const tri = pickTriangle()

        const i0 = indexArray ? indexArray[tri * 3 + 0] : tri * 3 + 0
        const i1 = indexArray ? indexArray[tri * 3 + 1] : tri * 3 + 1
        const i2 = indexArray ? indexArray[tri * 3 + 2] : tri * 3 + 2

        getVertex(i0, a)
        getVertex(i1, b)
        getVertex(i2, c)

        getUv(i0, uvA)
        getUv(i1, uvB)
        getUv(i2, uvC)

        // Uniform barycentric sample on triangle.
        const r1 = Math.random()
        const r2 = Math.random()
        const sr1 = Math.sqrt(r1)
        const w0 = 1 - sr1
        const w1 = r2 * sr1
        const w2 = 1 - w0 - w1

        uvP.set(0, 0)
        uvP.addScaledVector(uvA, w0)
        uvP.addScaledVector(uvB, w1)
        uvP.addScaledVector(uvC, w2)

        const w = sampleChannel01(uvP.x, uvP.y)
        if (w < threshold) continue

        worldPos.set(0, 0, 0)
        worldPos.addScaledVector(a, w0)
        worldPos.addScaledVector(b, w1)
        worldPos.addScaledVector(c, w2)
        worldPos.applyMatrix4(terrainMesh.matrixWorld)
        worldPos.y += surfaceOffsetY

        const baseIndex = placed * 3
        offsets[baseIndex + 0] = worldPos.x
        offsets[baseIndex + 1] = worldPos.y
        offsets[baseIndex + 2] = worldPos.z

        scales[placed] = 0.5 + Math.random() * 0.7
        rands[placed] = Math.random()
        placed++
    }

    if (placed === 0) {
        console.warn(
            `Grass not spawned: mask channel '${channel}' never reached threshold=${threshold}`
        )
        return null
    }

    const usedOffsets = offsets.subarray(0, placed * 3)
    const usedScales = scales.subarray(0, placed)
    const usedRands = rands.subarray(0, placed)

    const grass = createGrass(scene, {
        ...grassOptions,
        instanceOffsets: usedOffsets,
        instanceScales: usedScales,
        instanceRands: usedRands
    })

    if (import.meta.env.DEV) {
        console.log(`Grass spawned from mask: placed=${placed} attempts=${attempts}`)
    }

    return grass
}
