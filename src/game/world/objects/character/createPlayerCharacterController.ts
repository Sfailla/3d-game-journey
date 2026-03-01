import * as THREE from 'three'
import {
    createKeyboardMovement,
    type KeyboardMovement
} from '../../../input/createKeyboardMovement'
import type { Character } from './createCharacter'

export type PlayerCharacterController = {
    update: (camera: THREE.Camera) => void
    dispose: () => void
}

type CreatePlayerCharacterControllerParams = {
    character: Character
    input?: KeyboardMovement
}

export function createPlayerCharacterController(
    params: CreatePlayerCharacterControllerParams
): PlayerCharacterController {
    const { character } = params
    const input = params.input ?? createKeyboardMovement()

    // Cache vectors to avoid per-frame allocations.
    const forward = new THREE.Vector3()
    const right = new THREE.Vector3()
    const moveWorld = new THREE.Vector3()
    const moveXZ = new THREE.Vector2()

    character.setControlMode('player')

    return {
        update(camera: THREE.Camera) {
            const axes = input.getMoveAxes()
            const isRunHeld = input.isRunHeld()
            const jumpPressed = input.consumeJumpPressed()

            // Map input to world-space XZ using camera yaw.
            camera.getWorldDirection(forward)

            forward.y = 0

            const fLenSq = forward.lengthSq()

            if (fLenSq < 1e-8) {
                forward.set(0, 0, -1)
            } else {
                forward.multiplyScalar(1 / Math.sqrt(fLenSq))
            }

            // Right-handed basis on XZ plane: right = forward × up
            right.crossVectors(forward, THREE.Object3D.DEFAULT_UP).normalize()

            moveWorld.set(0, 0, 0).addScaledVector(right, axes.x).addScaledVector(forward, axes.y)

            moveXZ.set(moveWorld.x, moveWorld.z)
            if (moveXZ.lengthSq() > 1) moveXZ.normalize()

            character.setDesiredMoveXZ(moveXZ)
            character.setDesiredRun(isRunHeld)

            if (jumpPressed) character.triggerJump()
        },
        dispose() {
            input.dispose()
        }
    }
}
