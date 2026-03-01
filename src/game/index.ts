import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { Assets } from './assets/Assets'
import { manifest } from './assets/manifest'
import { runComputeDemo } from './compute/runComputeDemo'
import { createCamera } from './core/createCamera'
import { createControls } from './core/createControls'
import { createRenderer } from './core/createRenderer'
import { createScene } from './core/createScene'
import { Sizes } from './core/Sizes'
import { Time } from './core/Time'
import { createDebug } from './debug/Debug'
import { createStatsGlOverlay, type StatsGlOverlay } from './debug/StatsGl'
import { createPointerLook } from './input/createPointerLook'
import { createWorld } from './world/createWorld'

type Canvas = { canvas: HTMLCanvasElement }

export class Game {
    static create({ canvas }: Canvas) {
        return new Game({ canvas })
    }

    private readonly canvas: HTMLCanvasElement

    private readonly debug = createDebug()
    private readonly sizes = new Sizes()
    private readonly time = new Time()
    readonly assets = new Assets()

    private readonly scene: THREE.Scene
    private readonly camera: THREE.PerspectiveCamera
    private readonly controls: ReturnType<typeof createControls>
    private readonly pointerLook: ReturnType<typeof createPointerLook>

    // Third-person camera state.
    private readonly followPos = new THREE.Vector3()
    private readonly followLookAt = new THREE.Vector3()
    private readonly followForward = new THREE.Vector3()
    private readonly followDesiredCamPos = new THREE.Vector3()
    private readonly followQuat = new THREE.Quaternion()

    private followYaw = 0
    private followPitch = 0.35
    private hasFollowAngles = false

    private manualLookCooldownSeconds = 0
    private readonly followPrevPos = new THREE.Vector3()
    private hasFollowPrevPos = false

    private static dampAngle(current: number, target: number, lambda: number, dt: number) {
        // Shortest-arc interpolation for angles.
        const twoPi = Math.PI * 2
        let delta = (target - current) % twoPi
        if (delta > Math.PI) delta -= twoPi
        if (delta < -Math.PI) delta += twoPi

        const t = 1 - Math.exp(-lambda * dt)
        return current + delta * t
    }

    private renderer: WebGPURenderer | null = null

    // DEV-only performance monitor (stats-gl).
    private stats: StatsGlOverlay | null = null

    private world: ReturnType<typeof createWorld> | null = null

    private unsubscribeResize: (() => void) | null = null
    private unsubscribeTick: (() => void) | null = null

    private initialized = false

    private constructor({ canvas }: Canvas) {
        this.canvas = canvas

        this.scene = createScene()
        this.camera = createCamera(this.sizes)
        this.scene.add(this.camera)

        this.controls = createControls(this.camera, this.canvas)
        this.pointerLook = createPointerLook({ element: this.canvas, button: 2 })
    }

    async init() {
        if (this.initialized) return
        // Load all registered assets before creating the world.
        // This is the "ready boundary" so nothing tries to use assets early.
        await this.assets.load(manifest)

        this.world = createWorld(this.scene, this.assets)

        this.renderer = await createRenderer({ canvas: this.canvas, sizes: this.sizes })

        // FPS/CPU overlay (DEV only)
        if (import.meta.env.DEV) {
            this.stats = await createStatsGlOverlay({ renderer: this.renderer })
        }

        // Minimal TSL + compute example (runs once in dev).
        if (import.meta.env.DEV) {
            const { result } = await runComputeDemo(this.renderer)
            console.log('[compute demo] first 16 values:', Array.from(result.slice(0, 16)))
        }

        this.unsubscribeResize = this.sizes.onResize(() => this.resize())
        this.unsubscribeTick = this.time.onTick(deltaSeconds => this.tick(deltaSeconds))

        this.resize()

        this.initialized = true
    }

    start() {
        if (!this.initialized) {
            throw new Error('Game not initialized. Call await game.init() before start().')
        }
        this.time.start()
    }

    stop() {
        this.time.stop()
    }

    destroy() {
        this.stop()

        if (this.stats) {
            this.stats.destroy()
            this.stats = null
        }

        this.unsubscribeTick?.()
        this.unsubscribeTick = null

        this.unsubscribeResize?.()
        this.unsubscribeResize = null

        this.world?.dispose()
        this.world = null

        this.pointerLook.dispose()

        this.assets.dispose()
        this.debug.destroy()
        this.sizes.destroy()
        this.time.destroy()

        this.renderer?.dispose()
        this.renderer = null
    }

    private resize() {
        this.camera.aspect = this.sizes.width / this.sizes.height
        this.camera.updateProjectionMatrix()

        if (!this.renderer) return

        this.renderer.setSize(this.sizes.width, this.sizes.height)
        this.renderer.setPixelRatio(this.sizes.pixelRatio)
    }

    private tick(deltaSeconds: number) {
        // OrbitControls are disabled while in 3rd-person follow.
        if (this.controls.enabled) this.controls.update()

        // Let the world run per-frame behavior (e.g. billboarding).
        this.world?.update(this.camera, deltaSeconds)

        // Camera follow (3rd person): keep a stable offset behind the character.
        const followTarget = this.world?.getCameraFollowTarget()
        if (followTarget) {
            // Disable orbit while following to avoid fighting input.
            this.controls.enabled = false

            followTarget.getWorldPosition(this.followPos)
            followTarget.getWorldQuaternion(this.followQuat)

            // Initialize yaw behind the character on first acquire.
            if (!this.hasFollowAngles) {
                this.followForward.set(0, 0, 1).applyQuaternion(this.followQuat)
                this.followForward.y = 0
                const fLenSq = this.followForward.lengthSq()
                if (fLenSq < 1e-8) {
                    this.followForward.set(0, 0, 1)
                } else {
                    this.followForward.multiplyScalar(1 / Math.sqrt(fLenSq))
                }

                const characterYaw = Math.atan2(this.followForward.x, this.followForward.z)
                this.followYaw = characterYaw + Math.PI
                this.followPitch = 0.35
                this.hasFollowAngles = true
            }

            // Right-mouse drag: yaw/pitch orbit.
            const lookDelta = this.pointerLook.consumeDelta()
            const lookSensitivity = 0.0025
            const hadManualLook = lookDelta.lengthSq() > 0
            if (hadManualLook) {
                this.followYaw += lookDelta.x * lookSensitivity
                this.followPitch -= lookDelta.y * lookSensitivity
                this.manualLookCooldownSeconds = 0.6
            }
            this.followPitch = THREE.MathUtils.clamp(this.followPitch, 0.1, 1.15)

            // Tunables (simple defaults).
            const distance = 5.0
            const height = 0.6
            const lookAtHeight = 1.4
            const stiffness = 12.0

            // Desired camera position from yaw/pitch orbit.
            const cosPitch = Math.cos(this.followPitch)
            const sinPitch = Math.sin(this.followPitch)
            this.followDesiredCamPos.set(
                Math.sin(this.followYaw) * cosPitch,
                sinPitch,
                Math.cos(this.followYaw) * cosPitch
            )
            this.followDesiredCamPos.multiplyScalar(distance)
            this.followDesiredCamPos.add(this.followPos)
            this.followDesiredCamPos.y += height

            // Smooth camera motion.
            const dt = Math.min(Math.max(deltaSeconds, 0), 0.05)
            this.manualLookCooldownSeconds = Math.max(0, this.manualLookCooldownSeconds - dt)

            // Auto-yaw follow while moving (classic 3rd-person feel).
            // When the player is moving and the user isn't actively orbiting,
            // steer the camera behind the character's facing.
            if (this.manualLookCooldownSeconds <= 0) {
                if (!this.hasFollowPrevPos) {
                    this.followPrevPos.copy(this.followPos)
                    this.hasFollowPrevPos = true
                } else {
                    const dx = this.followPos.x - this.followPrevPos.x
                    const dz = this.followPos.z - this.followPrevPos.z
                    const speedXZ = Math.sqrt(dx * dx + dz * dz) / Math.max(dt, 1e-6)
                    this.followPrevPos.copy(this.followPos)

                    if (speedXZ > 0.1) {
                        // Character yaw from forward vector.
                        this.followForward.set(0, 0, 1).applyQuaternion(this.followQuat)
                        this.followForward.y = 0
                        const fLenSq = this.followForward.lengthSq()
                        if (fLenSq > 1e-8) {
                            this.followForward.multiplyScalar(1 / Math.sqrt(fLenSq))
                        } else {
                            this.followForward.set(0, 0, 1)
                        }

                        const characterYaw = Math.atan2(this.followForward.x, this.followForward.z)
                        const desiredYawBehind = characterYaw + Math.PI
                        this.followYaw = Game.dampAngle(this.followYaw, desiredYawBehind, 6.0, dt)
                    }
                }
            } else {
                // While orbiting, don't accumulate speed samples.
                this.hasFollowPrevPos = false
            }

            const t = 1 - Math.exp(-stiffness * dt)
            this.camera.position.lerp(this.followDesiredCamPos, t)

            // Look slightly above the character pivot.
            this.followLookAt
                .copy(this.followPos)
                .addScaledVector(THREE.Object3D.DEFAULT_UP, lookAtHeight)
            this.camera.lookAt(this.followLookAt)

            // Keep controls target in sync for future toggles.
            this.controls.target.copy(this.followLookAt)
        } else {
            // No follow target -> restore orbit.
            this.controls.enabled = true
            this.hasFollowAngles = false
            this.manualLookCooldownSeconds = 0
            this.hasFollowPrevPos = false
        }

        if (!this.renderer) return

        // For GPU timing, stats-gl expects begin/end around the render pass
        // (unless it successfully patched the renderer via init(renderer)).
        this.stats?.begin()

        const rendererAny = this.renderer as any
        const renderResult = rendererAny.render(this.scene, this.camera)

        // WebGPU timestamp queries can significantly impact perf.
        // Only resolve timestamps when explicitly enabled.
        // Use: http://localhost:5173/?gpu=1
        const enableGpuTimings =
            import.meta.env.DEV &&
            typeof window !== 'undefined' &&
            new URLSearchParams(window.location.search).has('gpu')

        if (enableGpuTimings) {
            // stats-gl enables WebGPU timestamp queries when GPU tracking is on.
            // We must resolve them periodically, otherwise the internal query pool overflows.
            const resolveTimestampsAsync = rendererAny.resolveTimestampsAsync as
                | ((type: unknown) => Promise<void>)
                | undefined

            if (typeof resolveTimestampsAsync === 'function') {
                const resolve = () =>
                    resolveTimestampsAsync.call(rendererAny, (THREE as any).TimestampQuery?.RENDER)

                if (renderResult && typeof (renderResult as Promise<void>).then === 'function') {
                    void (renderResult as Promise<void>).then(resolve)
                } else {
                    void resolve()
                }
            }
        }

        this.stats?.end()
        this.stats?.update()
    }
}
