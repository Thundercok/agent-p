import QtQuick
import QtQuick.Layouts

// Chuột's three steps from the v8 mock: tìm đoạn → đối chiếu → trích nguồn.
// Each is a die-cut sticker with a short state word under it.
RowLayout {
    id: root
    objectName: "stepStickers"
    property var steps: []        // liveSnapshot.processSteps
    property bool busy: false
    property bool notFound: false
    spacing: 0

    // Picked with the user on 2026-11-24: nothing when done, the filled icon says it.
    readonly property var stateWords: ({ working: "chờ chút", done: "", missed: "trống" })
    readonly property var slots: [
        { key: "find", label: "tìm đoạn", icon: "search", stage: "Tìm" },
        { key: "check", label: "đối chiếu", icon: "verify", stage: "Đối chiếu" },
        { key: "quote", label: "trích nguồn", icon: "quote", stage: "Nguồn" }
    ]

    function stage(name) {
        const list = root.steps || []
        for (let i = 0; i < list.length; i++)
            if (list[i].shortTitle === name) return list[i]
        return null
    }

    // "working" | "done" | "missed" | "" for slot i.
    // While busy the engine only reports finished tool calls, so only "tìm đoạn" can finish;
    // the check and the quote are settled once the answer is in.
    function phaseOf(i) {
        if (root.notFound) return i === 0 ? "missed" : ""
        const found = stage("Tìm") !== null
        if (root.busy) {
            if (i === 0) return found ? "done" : "working"
            if (i === 1) return found ? "working" : ""
            return ""
        }
        if (i === 0) return found ? "done" : ""
        if (i === 1) {
            const check = stage("Đối chiếu")
            if (!check) return ""
            return check.status === "verified_pass" ? "done" : check.status === "verified_fail" ? "missed" : ""
        }
        return stage("Nguồn") !== null ? "done" : ""
    }

    Repeater {
        model: root.slots.length * 2 - 1
        delegate: Loader {
            required property int index
            readonly property bool isArrow: index % 2 === 1
            readonly property int slot: Math.floor(index / 2)
            Layout.fillWidth: !isArrow
            Layout.preferredWidth: isArrow ? 26 : 1
            Layout.alignment: Qt.AlignTop
            sourceComponent: isArrow ? arrow : sticker
        }
    }

    Component {
        id: arrow
        Item {
            readonly property bool lit: root.phaseOf(parent.slot) === "done"
            implicitHeight: 40
            DeskIcon {
                anchors.centerIn: parent
                width: 18
                height: 18
                name: "arrow-right"
                color: desk.chuotLine
                opacity: parent.lit ? 0.6 : 0.25
                Behavior on opacity { NumberAnimation { duration: desk.reduceMotion ? 0 : 600 } }
            }
        }
    }

    Component {
        id: sticker
        ColumnLayout {
            id: stepCol
            readonly property var info: root.slots[parent.slot]
            readonly property string phase: root.phaseOf(parent.slot)
            objectName: "step_" + info.key
            spacing: 4
            Accessible.role: Accessible.StaticText
            Accessible.name: info.label + (root.stateWords[phase] ? ", " + root.stateWords[phase] : (phase === "done" ? ", xong" : ""))

            Item {
                Layout.alignment: Qt.AlignHCenter
                implicitWidth: 40
                implicitHeight: 40
                Rectangle { x: 0; y: 3; width: 40; height: 40; radius: 12; color: desk.chuotLine; opacity: 0.12 }
                Rectangle {
                    id: dot
                    width: 40
                    height: 40
                    radius: 12
                    color: desk.chuotSticker
                    border.width: 1
                    border.color: Qt.rgba(desk.chuotLine.r, desk.chuotLine.g, desk.chuotLine.b, 0.12)
                    DeskIcon {
                        anchors.centerIn: parent
                        width: 22
                        height: 22
                        name: stepCol.info.icon
                        fillColor: stepCol.phase === "done" ? String(desk.chuotMint) : ""
                        color: stepCol.phase === "missed" ? desk.chuotWarn
                            : (stepCol.phase === "" ? Qt.tint(desk.chuotSticker, desk.chuotAlpha(desk.chuotLine, 0.45)) : desk.chuotAccent)
                    }
                    SequentialAnimation on scale {
                        running: stepCol.phase === "working" && !desk.reduceMotion
                        loops: Animation.Infinite
                        alwaysRunToEnd: true
                        NumberAnimation { to: 1.07; duration: 800; easing.type: Easing.InOutSine }
                        NumberAnimation { to: 1.0; duration: 800; easing.type: Easing.InOutSine }
                    }
                }
            }
            Rectangle {
                Layout.alignment: Qt.AlignHCenter
                implicitWidth: chipLabel.implicitWidth + 18
                implicitHeight: chipLabel.implicitHeight + 4
                radius: 9
                rotation: parent.parent.slot === 0 ? -2 : (parent.parent.slot === 2 ? 1.5 : 0)
                antialiasing: true
                color: desk.chuotSticker
                border.width: 1
                border.color: Qt.rgba(desk.chuotLine.r, desk.chuotLine.g, desk.chuotLine.b, 0.12)
                Text {
                    id: chipLabel
                    anchors.centerIn: parent
                    text: stepCol.info.label
                    font.family: desk.chuotFont
                    font.pixelSize: desk.deskTheme.chuotTextChip
                    color: desk.chuotInk
                }
            }
            Text {
                Layout.alignment: Qt.AlignHCenter
                Layout.preferredHeight: 16
                text: root.stateWords[stepCol.phase] || ""
                font.family: desk.chuotFont
                font.pixelSize: desk.deskTheme.chuotTextSmall
                color: stepCol.phase === "missed" ? desk.chuotWarn : desk.chuotMuted
            }
        }
    }
}
