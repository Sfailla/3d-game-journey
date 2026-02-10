import type { WebGPURenderer } from 'three/webgpu'

export type StatsGlOverlay = {
    dom: HTMLElement
    begin: () => void
    end: () => void
    update: () => void
    destroy: () => void
}

export async function createStatsGlOverlay({
    renderer
}: {
    renderer?: WebGPURenderer
} = {}): Promise<StatsGlOverlay> {
    const { default: Stats } = await import('stats-gl')

    const devParams =
        import.meta.env.DEV && typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search)
            : null

    // GPU timing in WebGPU requires timestamp queries AND resolving those queries.
    // In this repo, resolving is gated behind `?gpu=1` in the render loop.
    const enableGpuTimings = !!devParams?.has('gpu')

    const stats = new Stats({
        // Keep this lightweight by default.
        trackFPS: true,
        trackGPU: enableGpuTimings,
        trackHz: false,
        trackCPT: false,
        minimal: false,
        horizontal: true
    }) as any

    let initPatchedRenderer = false

    // If a three renderer is provided, stats-gl can patch it.
    // This lets stats-gl wrap render calls without us calling begin()/end().
    if (renderer && typeof stats.init === 'function') {
        try {
            stats.init(renderer)
            initPatchedRenderer = true
        } catch (err) {
            // Non-fatal: we'll still show the FPS/CPU panels.
            console.warn('[stats-gl] init(renderer) failed; continuing without renderer patch', err)
        }
    }

    // Helpful hint: GPU timings require WebGL timer queries or WebGPU timestamp-query.
    // Having a physical GPU is not enough; the browser must expose timing queries.
    if (renderer && enableGpuTimings) {
        const device =
            (renderer as any)?.backend?.device ??
            (renderer as any)?.getContext?.()?.device ??
            (renderer as any)?.context?.device

        const hasTimestampQuery = !!device?.features?.has?.('timestamp-query')

        if (!hasTimestampQuery) {
            console.warn(
                '[stats-gl] GPU panel shows 0.00 because WebGPU timestamp queries are not available in this browser/device context. ' +
                    'Try Chrome/Edge with WebGPU enabled; some browsers require enabling developer/unsafe WebGPU features for timestamp-query.'
            )
        }
    }

    const dom = stats.dom as HTMLElement
    dom.style.position = 'fixed'
    dom.style.left = '0'
    dom.style.top = '0'
    dom.style.zIndex = '9999'
    dom.style.pointerEvents = 'none'

    document.body.appendChild(dom)

    return {
        dom,
        begin() {
            if (initPatchedRenderer) return
            stats.begin?.()
        },
        end() {
            if (initPatchedRenderer) return
            stats.end?.()
        },
        update() {
            stats.update()
        },
        destroy() {
            dom.remove()
        }
    }
}
