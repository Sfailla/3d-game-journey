import * as THREE from 'three'

export type PointerLook = {
    consumeDelta: () => THREE.Vector2
    dispose: () => void
}

type CreatePointerLookParams = {
    element: HTMLElement
    /** Right mouse button by default. */
    button?: 0 | 1 | 2
}

export function createPointerLook(params: CreatePointerLookParams): PointerLook {
    const { element, button = 2 } = params

    let activePointerId: number | null = null
    let lastX = 0
    let lastY = 0

    const delta = new THREE.Vector2(0, 0)

    const onContextMenu = (e: Event) => {
        // Right-drag look should not open a context menu.
        e.preventDefault()
    }

    const onPointerDown = (e: PointerEvent) => {
        if (e.button !== button) return

        activePointerId = e.pointerId
        lastX = e.clientX
        lastY = e.clientY

        element.setPointerCapture(e.pointerId)
        e.preventDefault()
    }

    const onPointerMove = (e: PointerEvent) => {
        if (activePointerId === null) return
        if (e.pointerId !== activePointerId) return

        const dx = e.clientX - lastX
        const dy = e.clientY - lastY
        lastX = e.clientX
        lastY = e.clientY

        delta.x += dx
        delta.y += dy

        e.preventDefault()
    }

    const onPointerUp = (e: PointerEvent) => {
        if (activePointerId === null) return
        if (e.pointerId !== activePointerId) return

        try {
            element.releasePointerCapture(e.pointerId)
        } catch {
            // ignore
        }

        activePointerId = null
        e.preventDefault()
    }

    element.addEventListener('contextmenu', onContextMenu)
    element.addEventListener('pointerdown', onPointerDown)
    element.addEventListener('pointermove', onPointerMove)
    element.addEventListener('pointerup', onPointerUp)
    element.addEventListener('pointercancel', onPointerUp)

    return {
        consumeDelta() {
            const out = delta.clone()
            delta.set(0, 0)
            return out
        },
        dispose() {
            element.removeEventListener('contextmenu', onContextMenu)
            element.removeEventListener('pointerdown', onPointerDown)
            element.removeEventListener('pointermove', onPointerMove)
            element.removeEventListener('pointerup', onPointerUp)
            element.removeEventListener('pointercancel', onPointerUp)
        }
    }
}
