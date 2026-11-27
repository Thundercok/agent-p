import QtQuick

// Chuột's voice inside the card (v8 mock): one short lowercase line, typed out, big and spaced.
Text {
    id: voice
    objectName: "voiceLine"
    property string line: ""
    property int typed: 0
    readonly property bool typing: typed < line.length

    text: line.substring(0, typed) + (typing ? "▏" : "")
    visible: line.length > 0
    wrapMode: Text.Wrap
    font.family: desk.chuotFont
    font.pixelSize: desk.deskTheme.chuotTextVoice
    font.letterSpacing: 1.3
    font.wordSpacing: 2
    lineHeight: 1.3
    color: desk.chuotInk
    Accessible.role: Accessible.StaticText
    Accessible.name: line

    onLineChanged: {
        typed = desk.reduceMotion ? line.length : 0
        typer.restart()
    }
    Timer {
        id: typer
        interval: 33
        repeat: true
        running: voice.typing && !desk.reduceMotion
        onTriggered: voice.typed += 1
    }
}
