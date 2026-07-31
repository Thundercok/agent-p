import QtQuick

// Hand-drawn ink outline for Chuột's boxes (v8 mock). QML has no SVG displacement filter,
// so the rounded rectangle is traced with a small fixed wobble and painted once per size.
Canvas {
    id: frame
    property color ink: desk.chuotLine
    property real lineWidth: 3
    property real cornerRadius: 18
    property int seed: 7
    antialiasing: true
    renderStrategy: Canvas.Cooperative
    onWidthChanged: requestPaint()
    onHeightChanged: requestPaint()
    onInkChanged: requestPaint()

    function wob(t) {
        // smooth, repeatable noise along the perimeter (two slow sines, phase from the seed)
        return 0.55 * Math.sin(t * 0.06 + seed) + 0.35 * Math.sin(t * 0.17 + seed * 2.3)
    }

    onPaint: {
        const ctx = getContext("2d")
        ctx.reset()
        const w = width, h = height, r = Math.min(cornerRadius, w / 2, h / 2), m = lineWidth / 2 + 1.5
        const pts = []
        const push = (x, y, nx, ny) => pts.push([x, y, nx, ny])
        const step = 6
        for (let x = m + r; x <= w - m - r; x += step) push(x, m, 0, -1)
        for (let a = -Math.PI / 2; a <= 0; a += 0.2) push(w - m - r + r * Math.cos(a), m + r + r * Math.sin(a), Math.cos(a), Math.sin(a))
        for (let y = m + r; y <= h - m - r; y += step) push(w - m, y, 1, 0)
        for (let a = 0; a <= Math.PI / 2; a += 0.2) push(w - m - r + r * Math.cos(a), h - m - r + r * Math.sin(a), Math.cos(a), Math.sin(a))
        for (let x = w - m - r; x >= m + r; x -= step) push(x, h - m, 0, 1)
        for (let a = Math.PI / 2; a <= Math.PI; a += 0.2) push(m + r + r * Math.cos(a), h - m - r + r * Math.sin(a), Math.cos(a), Math.sin(a))
        for (let y = h - m - r; y >= m + r; y -= step) push(m, y, -1, 0)
        for (let a = Math.PI; a <= Math.PI * 1.5; a += 0.2) push(m + r + r * Math.cos(a), m + r + r * Math.sin(a), Math.cos(a), Math.sin(a))
        ctx.beginPath()
        for (let i = 0; i < pts.length; i++) {
            const d = wob(i * step)
            const p = pts[i]
            if (i === 0) ctx.moveTo(p[0] + p[2] * d, p[1] + p[3] * d)
            else ctx.lineTo(p[0] + p[2] * d, p[1] + p[3] * d)
        }
        ctx.closePath()
        ctx.lineJoin = "round"
        ctx.lineWidth = lineWidth
        ctx.strokeStyle = ink
        ctx.stroke()
    }
}
