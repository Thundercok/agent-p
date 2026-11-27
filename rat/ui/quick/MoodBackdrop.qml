import QtQuick
import QtQuick.Shapes

// The light inside Chuột's card (v8 mock): a pink glow in the bottom-left corner, a blue one
// bottom-right and a paper grain over both. The glows swell while Chuột works and fade
// when the file has nothing. The mock's big blobs live outside the card, on the desktop,
// so they are not drawn here.
Item {
    id: backdrop
    property string state_: "idle"   // "idle" | "working" | "missed"
    property real swell: state_ === "working" ? 1.25 : state_ === "missed" ? 0.85 : 1.0
    property real glowStrength: state_ === "working" ? 0.5 : state_ === "missed" ? 0.16 : 0.36
    Behavior on swell { NumberAnimation { duration: desk.reduceMotion ? 0 : 2400; easing.type: Easing.InOutCubic } }
    Behavior on glowStrength { NumberAnimation { duration: desk.reduceMotion ? 0 : 2400; easing.type: Easing.InOutCubic } }
    clip: true

    component Glow: Shape {
        id: glow
        property color tint
        property real cx
        property real cy
        property real reach
        anchors.fill: parent
        ShapePath {
            strokeWidth: -1
            strokeColor: "transparent"
            fillGradient: RadialGradient {
                centerX: glow.cx; centerY: glow.cy
                focalX: glow.cx; focalY: glow.cy
                centerRadius: Math.max(1, glow.reach * backdrop.swell)
                GradientStop { position: 0.0; color: desk.chuotAlpha(glow.tint, backdrop.glowStrength) }
                GradientStop { position: 1.0; color: desk.chuotAlpha(glow.tint, 0) }
            }
            PathRectangle { x: 0; y: 0; width: glow.width; height: glow.height }
        }
    }

    Glow { tint: desk.chuotGlow1; cx: backdrop.width * 0.18; cy: backdrop.height; reach: backdrop.width * 0.55 }
    Glow { tint: desk.chuotGlow2; cx: backdrop.width * 0.8; cy: backdrop.height * 1.05; reach: backdrop.width * 0.55 }

    Image {
        anchors.fill: parent
        source: "../textures/grain.png"
        fillMode: Image.Tile
        opacity: desk.darkMode ? 0.06 : 0.14
        smooth: false
    }
}
