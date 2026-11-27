import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// v8's pill: white sticker face, ink outline, Chuột's handwriting.
Button {
    id: pill
    property string iconName: ""
    hoverEnabled: true
    leftPadding: text ? 12 : 6
    rightPadding: text ? 12 : 6
    topPadding: 2
    bottomPadding: 4
    implicitHeight: 30
    Accessible.name: text
    contentItem: RowLayout {
        spacing: 6
        DeskIcon {
            visible: Boolean(pill.iconName)
            name: pill.iconName
            color: desk.ink
            Layout.preferredWidth: 15
            Layout.preferredHeight: 15
        }
        Text {
            visible: Boolean(pill.text)
            text: pill.text
            font.family: desk.chuotFont
            font.pixelSize: desk.deskTheme.chuotTextChip
            color: desk.ink
        }
    }
    background: Rectangle {
        radius: height / 2
        color: pill.down ? desk.selectedSurface : pill.hovered ? desk.hoverSurface : desk.chuotSticker
        border.width: pill.visualFocus ? 3 : 2
        border.color: pill.visualFocus ? desk.accent : desk.chuotLine
    }
}
