import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

Button {
    id: control
    property bool primary: false
    property bool elideText: false
    property bool subtle: false
    property bool plain: false
    // Chuột's card (v8): white sticker pill, ink outline, hand font
    property bool chuot: false
    // How far the face sinks while pressed. Read by tests/test_quick_press_depth.py.
    readonly property int pressDepth: (down && !desk.reduceMotion) ? ((iconOnly || plain) ? 1 : 2) : 0
    readonly property bool iconOnly: subtle || (Boolean(iconName) && !Boolean(text)) || text === "⋯"
    opacity: enabled ? 1 : 0.45
    hoverEnabled: true
    font.pixelSize: 12
    font.weight: primary ? Font.DemiBold : Font.Medium
    leftPadding: plain ? 0 : iconOnly ? 6 : 10
    rightPadding: plain ? 0 : iconOnly ? 6 : 10
    topPadding: plain ? 2 : 5
    bottomPadding: plain ? 2 : 5
    property string iconName: ""
    property string trailingIconName: ""
    property int iconSize: 16
    property int trailingIconSize: 13
    property color iconColor: "transparent"
    contentItem: RowLayout {
        transform: Translate { y: control.pressDepth; Behavior on y { enabled: !desk.reduceMotion; NumberAnimation { duration: 70 } } }
        property color color: control.chuot
            ? (control.primary ? desk.chuotSticker : desk.chuotInk)
            : control.primary
            ? desk.accentText
            : control.plain
                ? ((control.highlighted || control.hovered) ? desk.ink : desk.muted)
                : (control.highlighted || control.hovered)
                    ? desk.ink
                    : (control.iconOnly ? desk.muted : desk.ink)
        spacing: (control.iconName || control.trailingIconName) && control.text ? 5 : 0
        DeskIcon {
            visible: Boolean(control.iconName)
            name: control.iconName
            color: control.iconColor.a > 0 ? control.iconColor : parent.color
            width: control.iconSize
            height: control.iconSize
            Layout.preferredWidth: control.iconSize
            Layout.preferredHeight: control.iconSize
            Layout.alignment: control.text ? Qt.AlignVCenter : (Qt.AlignHCenter | Qt.AlignVCenter)
        }
        Text {
            visible: Boolean(control.text)
            Layout.fillWidth: true
            text: control.text
            color: parent.color
            font.family: control.chuot ? desk.chuotFont : control.font.family
            font.pixelSize: control.chuot ? desk.deskTheme.chuotTextChip : control.font.pixelSize
            font.weight: control.chuot ? Font.Normal : control.font.weight
            horizontalAlignment: control.plain ? Text.AlignLeft : Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            wrapMode: control.elideText ? Text.NoWrap : Text.Wrap
            elide: control.elideText ? Text.ElideMiddle : Text.ElideNone
        }
        DeskIcon {
            visible: Boolean(control.trailingIconName)
            name: control.trailingIconName
            color: parent.color
            width: control.trailingIconSize
            height: control.trailingIconSize
            Layout.preferredWidth: control.trailingIconSize
            Layout.preferredHeight: control.trailingIconSize
            Layout.alignment: Qt.AlignVCenter
        }
    }
    background: Rectangle {
        visible: !control.plain
        transform: Translate { y: control.pressDepth; Behavior on y { enabled: !desk.reduceMotion; NumberAnimation { duration: 70 } } }
        radius: control.chuot ? height / 2 : (control.iconOnly ? 8 : 9)
        color: control.chuot
            ? (control.primary ? (control.down ? Qt.darker(desk.chuotAccent, 1.12) : control.hovered ? Qt.darker(desk.chuotAccent, 1.05) : desk.chuotAccent)
               : (control.down ? desk.selectedSurface : control.hovered ? Qt.tint(desk.chuotSticker, desk.chuotAlpha(desk.chuotAccent, 0.14)) : desk.chuotSticker))
            : control.primary
            ? (control.down ? Qt.darker(desk.accent, 1.12) : control.hovered ? Qt.darker(desk.accent, 1.05) : desk.accent)
            : control.iconOnly
                ? (control.down ? desk.selectedSurface : control.hovered ? desk.hoverSurface : "transparent")
                : (control.down || control.highlighted ? desk.selectedSurface : control.hovered ? desk.hoverSurface : desk.utilitySurface)
        border.color: control.chuot ? (control.visualFocus ? desk.accent : desk.chuotLine)
            : control.visualFocus
            ? desk.accent
            : (control.hovered || control.highlighted ? desk.selectedEdge : desk.edge)
        border.width: control.chuot ? (control.visualFocus ? 3 : (control.primary ? 2.5 : 2)) : (control.visualFocus ? 2 : (!control.primary && !control.iconOnly ? 1 : 0))
        Behavior on color { enabled: !desk.reduceMotion; ColorAnimation { duration: 90 } }
    }
}
