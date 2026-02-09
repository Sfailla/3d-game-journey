import * as THREE from 'three'
import { Fn, color, float, mix, texture, uv, vec2 } from 'three/tsl'
import { MeshStandardNodeMaterial } from 'three/webgpu'

export type SplatChannel = 'r' | 'g' | 'b' | 'a'

export type CreateSplatChannelSolidColorMaterialOptions = {
    maskTex: THREE.Texture
    channel: SplatChannel
    /** Color used when channel value is 0 (black). Accepts #RRGGBB or #RRGGBBAA. */
    color0: string
    /** Color used when channel value is 1 (full channel). Accepts #RRGGBB or #RRGGBBAA. */
    color1: string
    flipU?: boolean
    flipV?: boolean
    roughness?: number
    metalness?: number
    envMapIntensity?: number
}

function stripAlphaHex(hex: string) {
    const normalized = hex.trim()
    if (/^#?[0-9a-fA-F]{8}$/.test(normalized)) {
        const raw = normalized.startsWith('#') ? normalized.slice(1) : normalized
        return `#${raw.slice(0, 6)}`
    }
    return normalized
}

export function createSplatChannelSolidColorMaterial(
    options: CreateSplatChannelSolidColorMaterialOptions
) {
    const {
        maskTex,
        channel,
        color0,
        color1,
        flipU = false,
        flipV = false,
        roughness = 1.0,
        metalness = 0.0,
        envMapIntensity = 1.0
    } = options

    const c0 = stripAlphaHex(color0)
    const c1 = stripAlphaHex(color1)

    const blendNode = Fn(() => {
        const st = uv()
        const u = flipU ? float(1).sub(st.x) : st.x
        const v = flipV ? float(1).sub(st.y) : st.y
        const sample = texture(maskTex, vec2(u, v))
        const w = sample[channel]
        return mix(color(c0), color(c1), w)
    })

    const mat = new MeshStandardNodeMaterial({ roughness, metalness })
    mat.colorNode = blendNode()
    mat.envMapIntensity = envMapIntensity
    return mat
}
