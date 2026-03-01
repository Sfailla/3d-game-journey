import * as THREE from 'three'

export type KeyboardMovement = {
    getMoveAxes: () => THREE.Vector2
    isRunHeld: () => boolean
    consumeJumpPressed: () => boolean
    dispose: () => void
}

type CreateKeyboardMovementParams = {
    target?: Window | HTMLElement
}

type KeyState = Record<string, boolean>

export function createKeyboardMovement(
    params: CreateKeyboardMovementParams = {}
): KeyboardMovement {
    const target = params.target ?? window

    const down: KeyState = Object.create(null) as KeyState
    let jumpPressed = false

    const onKeyDown = (e: KeyboardEvent) => {
        down[e.code] = true

        if (e.code === 'Space') {
            // One-shot trigger; ignore OS key-repeat.
            if (!e.repeat) jumpPressed = true
            e.preventDefault()
        }

        // Prevent arrow keys from scrolling the page.
        if (e.code.startsWith('Arrow')) e.preventDefault()
    }

    const onKeyUp = (e: KeyboardEvent) => {
        down[e.code] = false

        if (e.code === 'Space') {
            e.preventDefault()
        }

        if (e.code.startsWith('Arrow')) e.preventDefault()
    }

    target.addEventListener('keydown', onKeyDown as any, { passive: false } as any)
    target.addEventListener('keyup', onKeyUp as any, { passive: false } as any)

    const axes = new THREE.Vector2()

    const isDown = (code: string) => down[code] === true

    return {
        getMoveAxes() {
            const forward =
                (isDown('KeyW') || isDown('ArrowUp') ? 1 : 0) +
                (isDown('KeyS') || isDown('ArrowDown') ? -1 : 0)
            const right =
                (isDown('KeyD') || isDown('ArrowRight') ? 1 : 0) +
                (isDown('KeyA') || isDown('ArrowLeft') ? -1 : 0)

            axes.set(right, forward)
            if (axes.lengthSq() > 1) axes.normalize()
            return axes
        },
        isRunHeld() {
            return isDown('ShiftLeft') || isDown('ShiftRight')
        },
        consumeJumpPressed() {
            const v = jumpPressed
            jumpPressed = false
            return v
        },
        dispose() {
            target.removeEventListener('keydown', onKeyDown as any)
            target.removeEventListener('keyup', onKeyUp as any)
        }
    }
}
