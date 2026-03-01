import * as THREE from 'three'
import { AnimationClip, AnimationMixer } from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export type Character = {
    getObject3D: () => THREE.Object3D | null
    setGroundRaycastRoot: (root: THREE.Object3D | null, opts?: { groundMeshName?: string }) => void
    setControlMode: (mode: 'wander' | 'player') => void
    setDesiredMoveXZ: (move: THREE.Vector2) => void
    setDesiredRun: (enabled: boolean) => void
    triggerJump: () => void
    update: (deltaSeconds: number) => void
    dispose: () => void
}

type CreateCharacterParams = {
    scene: THREE.Scene
    gltfLoader: GLTFLoader
    url?: string
    idleClipName?: string
    walkingClipName?: string
    runningClipName?: string
    jumpingClipName?: string
    spawnPosition?: THREE.Vector3
    castShadow?: boolean
    receiveShadow?: boolean
    walkSpeed?: number
    runSpeed?: number
    turnSpeed?: number
    idleSecondsMin?: number
    idleSecondsMax?: number
}

function disposeMaterial(material: THREE.Material) {
    const materialRecord = material as unknown as Record<string, unknown>
    for (const value of Object.values(materialRecord)) {
        if (value instanceof THREE.Texture) value.dispose()
    }

    material.dispose()
}

function disposeObject3D(root: THREE.Object3D) {
    root.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return

        obj.geometry?.dispose()

        const mat = obj.material
        if (!mat) return

        if (Array.isArray(mat)) mat.forEach(disposeMaterial)
        else disposeMaterial(mat)
    })
}

function collectMeshesFrom(root: THREE.Object3D, meshes: THREE.Mesh[]) {
    root.traverse(obj => {
        if (obj instanceof THREE.Mesh) meshes.push(obj)
    })
}

export function createCharacter(params: CreateCharacterParams): Character {
    const {
        scene,
        gltfLoader,
        url = '/game-char-model.glb',
        idleClipName = 'IDLE',
        walkingClipName = 'WALKING',
        runningClipName = 'RUNNING',
        jumpingClipName = 'JUMP',
        spawnPosition = new THREE.Vector3(0, 0, 0),
        castShadow = true,
        receiveShadow = false,
        walkSpeed = 8.0,
        runSpeed = 15.0,
        turnSpeed = 8.0,
        idleSecondsMin = 0.35,
        idleSecondsMax = 1.5
    } = params

    let disposed = false

    let root: THREE.Object3D | null = null
    let mixer: AnimationMixer | null = null

    let idleAction: THREE.AnimationAction | null = null
    let walkAction: THREE.AnimationAction | null = null
    let runAction: THREE.AnimationAction | null = null
    let jumpAction: THREE.AnimationAction | null = null
    let currentAction: THREE.AnimationAction | null = null

    // Ground raycast state.
    const raycaster = new THREE.Raycaster()
    const rayOrigin = new THREE.Vector3()
    const rayDir = new THREE.Vector3(0, -1, 0)
    let groundMeshes: THREE.Mesh[] = []

    // Wander state.
    type WanderMode = 'idle' | 'walk'
    let wanderMode: WanderMode = 'idle'
    let idleTimer = 0
    const targetXZ = new THREE.Vector2(0, 0)
    const tmpDirXZ = new THREE.Vector2(0, 0)
    const tmpForward = new THREE.Vector3(0, 0, 1)
    const tmpQuat = new THREE.Quaternion()

    // Player-control state.
    type ControlMode = 'wander' | 'player'
    let controlMode: ControlMode = 'wander'
    const desiredMoveXZ = new THREE.Vector2(0, 0)
    let desiredRun = false

    // Jump state (player only).
    let jumpRequested = false
    let jumpTimeRemaining = 0

    // Optional bounds derived from ground.
    let boundsXZ: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null

    const setAction = (next: THREE.AnimationAction | null) => {
        if (!next) return
        if (currentAction === next) return

        next.reset()
        next.enabled = true
        next.setEffectiveTimeScale(1)
        next.setEffectiveWeight(1)

        if (currentAction) {
            currentAction.crossFadeTo(next, 0.2, false)
        }

        next.play()
        currentAction = next
    }

    const sampleIdleSeconds = () => {
        const t = Math.random()
        return idleSecondsMin + (idleSecondsMax - idleSecondsMin) * t
    }

    const randomTargetXZ = () => {
        if (boundsXZ) {
            const x = THREE.MathUtils.lerp(boundsXZ.minX, boundsXZ.maxX, Math.random())
            const z = THREE.MathUtils.lerp(boundsXZ.minZ, boundsXZ.maxZ, Math.random())
            targetXZ.set(x, z)
            return
        }

        // Fallback: simple radius around origin.
        const r = 20
        const a = Math.random() * Math.PI * 2
        const u = Math.random()
        const radius = Math.sqrt(u) * r
        targetXZ.set(Math.cos(a) * radius, Math.sin(a) * radius)
    }

    const updateGroundY = () => {
        if (!root) return
        if (groundMeshes.length === 0) return

        // Cast from above downwards.
        rayOrigin.set(root.position.x, root.position.y + 250, root.position.z)
        raycaster.set(rayOrigin, rayDir)

        const hits = raycaster.intersectObjects(groundMeshes, false)
        if (hits.length === 0) return

        root.position.y = hits[0].point.y
    }

    const applyCharacterShadows = (node: THREE.Object3D) => {
        node.traverse(obj => {
            if (!(obj instanceof THREE.Mesh)) return
            obj.castShadow = castShadow
            obj.receiveShadow = receiveShadow
        })
    }

    void (async () => {
        try {
            const gltf = await gltfLoader.loadAsync(url)
            if (disposed) {
                disposeObject3D(gltf.scene)
                return
            }

            root = gltf.scene
            root.name = 'GAME_CHARACTER'
            root.position.copy(spawnPosition)

            applyCharacterShadows(root)

            mixer = new AnimationMixer(root)

            const idleClip =
                AnimationClip.findByName(gltf.animations, idleClipName) ?? gltf.animations[0]
            const walkClip =
                AnimationClip.findByName(gltf.animations, walkingClipName) ?? gltf.animations[1]
            const runClip =
                AnimationClip.findByName(gltf.animations, runningClipName) ?? gltf.animations[2]
            const jumpClip = AnimationClip.findByName(gltf.animations, jumpingClipName) ?? null

            if (!idleClip) {
                throw new Error(`Character is missing an '${idleClipName}' animation clip`)
            }
            if (!walkClip) {
                throw new Error(`Character is missing a '${walkingClipName}' animation clip`)
            }
            if (!runClip) {
                console.warn(
                    `Character is missing a '${runningClipName}' animation clip; running will fall back to walking.`
                )
            }

            idleAction = mixer.clipAction(idleClip)
            walkAction = mixer.clipAction(walkClip)
            runAction = runClip ? mixer.clipAction(runClip) : null

            if (!jumpClip) {
                console.warn(
                    `Character is missing a '${jumpingClipName}' animation clip; Space jump will be ignored.`
                )
                jumpAction = null
            } else {
                jumpAction = mixer.clipAction(jumpClip)
                jumpAction.setLoop(THREE.LoopOnce, 1)
                jumpAction.clampWhenFinished = true
            }

            setAction(idleAction)
            wanderMode = 'idle'
            idleTimer = sampleIdleSeconds()

            scene.add(root)
        } catch (err) {
            console.error('Failed to load character GLB', err)
        }
    })()

    const recomputeBoundsFromGroundMeshes = () => {
        if (groundMeshes.length === 0) {
            boundsXZ = null
            return
        }

        const box = new THREE.Box3()
        const tmp = new THREE.Box3()

        // Use a conservative bounds union (in world-space).
        box.makeEmpty()
        for (const m of groundMeshes) {
            tmp.setFromObject(m)
            box.union(tmp)
        }

        if (box.isEmpty()) {
            boundsXZ = null
            return
        }

        // Shrink slightly to keep the character away from edges.
        const padX = (box.max.x - box.min.x) * 0.05
        const padZ = (box.max.z - box.min.z) * 0.05

        boundsXZ = {
            minX: box.min.x + padX,
            maxX: box.max.x - padX,
            minZ: box.min.z + padZ,
            maxZ: box.max.z - padZ
        }
    }

    return {
        getObject3D() {
            return root
        },

        setGroundRaycastRoot(groundRoot: THREE.Object3D | null, opts) {
            const groundMeshName = opts?.groundMeshName

            groundMeshes = []

            if (!groundRoot) {
                boundsXZ = null
                return
            }

            if (groundMeshName) {
                const found = groundRoot.getObjectByName(groundMeshName)
                if (found) collectMeshesFrom(found, groundMeshes)
            } else {
                collectMeshesFrom(groundRoot, groundMeshes)
            }

            recomputeBoundsFromGroundMeshes()
            updateGroundY()
        },

        setControlMode(mode: ControlMode) {
            controlMode = mode
        },

        setDesiredMoveXZ(move: THREE.Vector2) {
            desiredMoveXZ.copy(move)
        },

        setDesiredRun(enabled: boolean) {
            desiredRun = enabled
        },

        triggerJump() {
            jumpRequested = true
        },

        update(deltaSeconds: number) {
            if (!root || !mixer) return

            const dt = Math.min(Math.max(deltaSeconds, 0), 0.05)
            mixer.update(dt)

            updateGroundY()

            const pos = root.position

            if (controlMode === 'player') {
                // Jump overrides locomotion animation temporarily.
                if (jumpRequested && jumpAction && jumpTimeRemaining <= 0) {
                    jumpRequested = false

                    // (Re)start jump.
                    setAction(jumpAction)
                    jumpTimeRemaining = jumpAction.getClip().duration
                } else {
                    jumpRequested = false
                }

                const isJumping = jumpTimeRemaining > 0
                if (isJumping) {
                    jumpTimeRemaining = Math.max(0, jumpTimeRemaining - dt)
                }

                const lenSq = desiredMoveXZ.lengthSq()
                if (lenSq < 1e-6) {
                    if (!isJumping) setAction(idleAction)
                    updateGroundY()
                    return
                }

                // Normalize desired direction.
                tmpDirXZ.copy(desiredMoveXZ)
                const invLen = 1 / Math.sqrt(lenSq)
                tmpDirXZ.multiplyScalar(invLen)

                const useRun = desiredRun && !!runAction
                if (!isJumping) setAction(useRun ? runAction : walkAction)

                const speed = useRun ? runSpeed : walkSpeed

                pos.x += tmpDirXZ.x * speed * dt
                pos.z += tmpDirXZ.y * speed * dt

                // Turn (yaw only)
                const yaw = Math.atan2(tmpDirXZ.x, tmpDirXZ.y)
                tmpQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw)
                root.quaternion.slerp(tmpQuat, 1 - Math.exp(-turnSpeed * dt))

                updateGroundY()
                return
            }

            if (wanderMode === 'idle') {
                idleTimer -= dt
                if (idleTimer > 0) return

                randomTargetXZ()
                setAction(walkAction)
                wanderMode = 'walk'
                return
            }

            // Walk mode.
            tmpDirXZ.set(targetXZ.x - pos.x, targetXZ.y - pos.z)

            const dist = tmpDirXZ.length()
            if (dist < 0.35) {
                setAction(idleAction)
                wanderMode = 'idle'
                idleTimer = sampleIdleSeconds()
                return
            }

            tmpDirXZ.multiplyScalar(1 / Math.max(dist, 1e-6))

            // Move
            pos.x += tmpDirXZ.x * walkSpeed * dt
            pos.z += tmpDirXZ.y * walkSpeed * dt

            // Turn (yaw only)
            const yaw = Math.atan2(tmpDirXZ.x, tmpDirXZ.y)
            tmpQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw)
            root.quaternion.slerp(tmpQuat, 1 - Math.exp(-turnSpeed * dt))

            // Keep y glued after motion.
            updateGroundY()

            // Maintain a stable forward vector for future features.
            tmpForward.set(0, 0, 1).applyQuaternion(root.quaternion)
        },

        dispose() {
            disposed = true

            if (root) {
                root.removeFromParent()
            }

            if (mixer && root) {
                mixer.stopAllAction()
                mixer.uncacheRoot(root)
            }

            if (root) {
                disposeObject3D(root)
                root = null
            }

            mixer = null
            idleAction = null
            walkAction = null
            runAction = null
            jumpAction = null
            currentAction = null

            groundMeshes = []
            boundsXZ = null
            desiredRun = false
            jumpRequested = false
            jumpTimeRemaining = 0
        }
    }
}
