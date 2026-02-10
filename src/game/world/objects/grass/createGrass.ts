import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
    attribute,
    billboarding,
    color,
    float,
    mix,
    positionGeometry,
    sin,
    smoothstep,
    time,
    vec3
} from 'three/tsl'
import { MeshBasicNodeMaterial } from 'three/webgpu'

export type Grass = {
    update: (camera: THREE.Camera) => void
    dispose: () => void
}

export type CreateGrassOptions = {
    instanceCount?: number
    bladeWidth?: number
    bladeHeight?: number
    /** Jittered grid spacing multiplier. Default = 0.5 (spacing = bladeWidth * 0.5). */
    spacingFactor?: number
    /** When true, creates a wireframe debug blade + vertex indices in dev builds. */
    enableDevDebugBlade?: boolean
    /** Optional precomputed per-instance world-space offsets (x,y,z). */
    instanceOffsets?: Float32Array
    /** Optional per-instance scales (length = instanceCount). */
    instanceScales?: Float32Array
    /** Optional per-instance randoms (length = instanceCount). */
    instanceRands?: Float32Array
    /** Optional wind speed multiplier node for dynamic control. Default = 1.0. */
    windSpeedNode?: number
}

function makeTextSprite(text: string, colorValue = '#ffffff') {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')

    if (!ctx) {
        throw new Error('Canvas 2D context not available')
    }

    canvas.width = 256
    canvas.height = 128

    ctx.clearRect(0, 0, canvas.width, canvas.height)

    ctx.fillStyle = 'rgba(0,0,0,0.55)'
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    ctx.font =
        '48px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'
    ctx.fillStyle = colorValue
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, canvas.width / 2, canvas.height / 2)

    const texture = new THREE.CanvasTexture(canvas)
    texture.needsUpdate = true

    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true })
    const sprite = new THREE.Sprite(material)

    return sprite
}

function addVertexIndexDebug(
    mesh: THREE.Mesh,
    {
        highlight,
        scale = 0.15
    }: {
        highlight?: (index: number, position: THREE.Vector3) => boolean
        scale?: number
    } = {}
) {
    const geometry = mesh.geometry
    const position = geometry.getAttribute('position')

    if (!position || position.itemSize < 3) return null

    const group = new THREE.Group()
    group.name = 'vertex-index-debug'

    const p = new THREE.Vector3()

    for (let i = 0; i < position.count; i++) {
        p.set(position.getX(i), position.getY(i), position.getZ(i))

        const isHighlighted = highlight?.(i, p) ?? false
        const sprite = makeTextSprite(String(i), isHighlighted ? '#ff4d4d' : '#ffffff')
        sprite.position.copy(p)
        sprite.scale.setScalar(isHighlighted ? scale * 1.25 : scale)
        group.add(sprite)
    }

    mesh.add(group)
    return group
}

function collapseTopVerticesToSinglePoint(
    geometry: THREE.BufferGeometry,
    { epsilon = 1e-5, weldTolerance = 1e-4 }: { epsilon?: number; weldTolerance?: number } = {}
) {
    const position = geometry.getAttribute('position')
    if (!position || position.itemSize < 3) return geometry

    let maxY = -Infinity
    for (let i = 0; i < position.count; i++) {
        maxY = Math.max(maxY, position.getY(i))
    }

    const indices: number[] = []
    const center = new THREE.Vector3(0, 0, 0)

    for (let i = 0; i < position.count; i++) {
        const y = position.getY(i)
        if (Math.abs(y - maxY) <= epsilon) {
            indices.push(i)
            center.x += position.getX(i)
            center.y += y
            center.z += position.getZ(i)
        }
    }

    if (indices.length <= 1) return geometry

    center.multiplyScalar(1 / indices.length)

    for (const i of indices) {
        position.setXYZ(i, center.x, center.y, center.z)
    }

    position.needsUpdate = true

    const welded = mergeVertices(geometry, weldTolerance)
    welded.computeVertexNormals()
    welded.computeBoundingBox()
    welded.computeBoundingSphere()

    return welded
}

export function createGrass(scene: THREE.Scene, options: CreateGrassOptions = {}): Grass {
    const {
        instanceCount = 10000,
        bladeWidth = 0.7,
        bladeHeight = 1.0,
        spacingFactor = 0.5,
        enableDevDebugBlade = false,
        instanceOffsets,
        instanceScales,
        instanceRands,
        windSpeedNode = 1.0
    } = options

    // --- Grass (instanced) ---
    const grassGeometry = new THREE.PlaneGeometry(bladeWidth, bladeHeight, 1, 1)

    // Collapse the top edge vertices into a single tip point (tapered blade).
    const triangleGrassGeometry = collapseTopVerticesToSinglePoint(grassGeometry)

    // Shift it up so the base sits at y = 0.
    triangleGrassGeometry.translate(0, bladeHeight / 2, 0)
    triangleGrassGeometry.attributes.position.needsUpdate = true
    triangleGrassGeometry.computeVertexNormals()

    // Node/TSL material so we can customize the vertex transform.
    const grassMaterial = new MeshBasicNodeMaterial({ color: 0x00ff00, side: THREE.FrontSide })

    // Per-instance attributes.
    const instanceOffset = attribute('instanceOffset', 'vec3')
    const instanceScale = attribute('instanceScale', 'float')
    const instanceRand = attribute('instanceRand', 'float')

    // Stable 0..1 height along blade.
    const height01 = positionGeometry.y.div(float(bladeHeight))

    // Fragment color.
    const baseT = height01.mul(height01)
    const baseColor = mix(color('#1b7d3c'), color('#5be06c'), baseT)

    const tipT = smoothstep(float(0.78), float(1.0), height01)
    const withTipHighlight = mix(baseColor, color('#a6ff7b'), tipT.mul(float(0.35)))

    const bladeBrightness = mix(float(0.82), float(1.18), instanceRand)
    grassMaterial.colorNode = withTipHighlight.mul(bladeBrightness)

    // Wind sway.
    const topHalfMask = smoothstep(float(0.45), float(1.0), height01)

    const windSpeed = float(windSpeedNode)
    const windTime = time.mul(windSpeed)

    const spatialPhase = instanceOffset.x.mul(float(0.6)).add(instanceOffset.z.mul(float(0.6)))
    const randomPhase = instanceRand.mul(float(Math.PI * 2))
    const phase = spatialPhase.add(randomPhase)

    const localPos = positionGeometry.mul(instanceScale)
    const bend = sin(windTime.add(phase)).mul(float(0.22))
    const bendX = localPos.y.mul(bend).mul(topHalfMask)

    grassMaterial.positionNode = localPos.add(vec3(bendX, 0, 0))

    grassMaterial.vertexNode = billboarding({
        position: instanceOffset.add(vec3(0, 0.001, 0)),
        horizontal: true,
        vertical: true
    })

    let grassDebugMesh: THREE.Mesh | null = null

    if (import.meta.env.DEV && enableDevDebugBlade) {
        grassDebugMesh = new THREE.Mesh(
            triangleGrassGeometry,
            new THREE.MeshBasicMaterial({
                wireframe: true,
                color: 0x00ff00,
                side: THREE.DoubleSide
            })
        )
        grassDebugMesh.position.set(0, 0.001, 0)

        const position = triangleGrassGeometry.getAttribute('position')
        let maxY = -Infinity
        for (let i = 0; i < position.count; i++) maxY = Math.max(maxY, position.getY(i))

        addVertexIndexDebug(grassDebugMesh, {
            highlight: (_i, p) => Math.abs(p.y - maxY) < 1e-5,
            scale: 0.12
        })

        // Intentionally not added by default; caller can add if desired.
        // scene.add(grassDebugMesh)
    }

    const resolvedCount = instanceOffsets ? Math.floor(instanceOffsets.length / 3) : instanceCount
    const spacing = bladeWidth * spacingFactor
    const gridDim = Math.ceil(Math.sqrt(resolvedCount))

    const grassInstancedGeometry = triangleGrassGeometry.clone()

    const offsets = new THREE.InstancedBufferAttribute(
        instanceOffsets ?? new Float32Array(resolvedCount * 3),
        3
    )
    const scales = new THREE.InstancedBufferAttribute(
        instanceScales ?? new Float32Array(resolvedCount),
        1
    )
    const rands = new THREE.InstancedBufferAttribute(
        instanceRands ?? new Float32Array(resolvedCount),
        1
    )

    if (!instanceOffsets || !instanceScales || !instanceRands) {
        for (let i = 0; i < resolvedCount; i++) {
            const gx = i % gridDim
            const gz = Math.floor(i / gridDim)

            const x0 = (gx - gridDim / 2) * spacing
            const z0 = (gz - gridDim / 2) * spacing

            const jitter = spacing * 0.35
            const x = x0 + (Math.random() - 0.5) * jitter
            const z = z0 + (Math.random() - 0.5) * jitter

            const scale = 0.5 + Math.random() * 0.5

            offsets.setXYZ(i, x, 0, z)
            scales.setX(i, scale)
            rands.setX(i, Math.random())
        }
    }

    grassInstancedGeometry.setAttribute('instanceOffset', offsets)
    grassInstancedGeometry.setAttribute('instanceScale', scales)
    grassInstancedGeometry.setAttribute('instanceRand', rands)

    const grassMesh = new THREE.InstancedMesh(grassInstancedGeometry, grassMaterial, resolvedCount)
    grassMesh.frustumCulled = false

    scene.add(grassMesh)

    return {
        update(_camera: THREE.Camera) {},
        dispose() {
            if (grassDebugMesh) {
                scene.remove(grassDebugMesh)
                ;(grassDebugMesh.material as THREE.Material).dispose()
                grassDebugMesh = null
            }

            scene.remove(grassMesh)
            grassMesh.geometry.dispose()
            ;(grassMesh.material as THREE.Material).dispose()

            grassInstancedGeometry.dispose()
            grassMaterial.dispose()
            grassGeometry.dispose()
            triangleGrassGeometry.dispose()
        }
    }
}
